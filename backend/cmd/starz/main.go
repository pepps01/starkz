// Command starz runs the Starz exchange API and its maintenance tasks.
//
//	starz serve                                   run migrations, then serve HTTP
//	starz migrate                                 apply database migrations
//	starz create-user -email E -password P -name N [-role R ...]
//	starz seed                                    load sample markets (development only)
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/google/uuid"

	"github.com/starz/exchange/internal/api"
	"github.com/starz/exchange/internal/auth"
	"github.com/starz/exchange/internal/exchange"
	"github.com/starz/exchange/internal/platform/config"
	"github.com/starz/exchange/internal/platform/db"
	"github.com/starz/exchange/internal/seed"
)

func main() {
	log := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	slog.SetDefault(log)
	if err := run(log, os.Args[1:]); err != nil {
		log.Error("fatal", "err", err)
		os.Exit(1)
	}
}

func run(log *slog.Logger, args []string) error {
	cmd := "serve"
	if len(args) > 0 {
		cmd, args = args[0], args[1:]
	}
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	pool, err := db.Connect(ctx, cfg.DatabaseURL)
	if err != nil {
		return err
	}
	defer pool.Close()
	if err := db.Migrate(ctx, pool); err != nil {
		return err
	}

	switch cmd {
	case "migrate":
		log.Info("migrations applied")
		return nil

	case "create-user":
		fs := flag.NewFlagSet("create-user", flag.ContinueOnError)
		email := fs.String("email", "", "email")
		password := fs.String("password", "", "password (min 10 chars)")
		name := fs.String("name", "", "display name")
		roles := fs.String("roles", "", "comma-separated roles to grant, e.g. market_admin,resolver")
		if err := fs.Parse(args); err != nil {
			return err
		}
		svc := auth.NewService(pool, cfg.SessionTTL, cfg.SecretKey, cfg.DemoGrantKobo)
		sess, err := svc.Register(ctx, auth.RegisterInput{Email: *email, Password: *password, DisplayName: *name}, auth.ClientInfo{IP: "cli"})
		if err != nil {
			return err
		}
		for _, r := range strings.Split(*roles, ",") {
			if r = strings.TrimSpace(r); r != "" {
				if err := auth.GrantRole(ctx, pool, nil, sess.User.ID, r); err != nil {
					return err
				}
			}
		}
		fmt.Printf("created user %s (%s) roles=[trader %s]\n", sess.User.ID, sess.User.Email, *roles)
		return nil

	case "seed":
		if cfg.Env == "production" {
			return errors.New("refusing to seed sample data in production")
		}
		n, err := seed.SampleMarkets(ctx, pool, uuid.Nil)
		if err != nil {
			return err
		}
		fmt.Printf("seeded %d sample markets\n", n)
		l, err := seed.Liquidity(ctx, pool, cfg.SecretKey)
		if err != nil {
			return err
		}
		fmt.Printf("seeded sample trades and order books for %d markets\n", l)
		return nil

	case "serve":
		srv := &http.Server{
			Addr:              cfg.Addr,
			Handler:           api.NewRouter(cfg, pool, log),
			ReadHeaderTimeout: 5 * time.Second,
			ReadTimeout:       15 * time.Second,
			WriteTimeout:      30 * time.Second,
			IdleTimeout:       60 * time.Second,
		}
		go func() {
			<-ctx.Done()
			shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			defer cancel()
			_ = srv.Shutdown(shutdown)
		}()
		go closeExpiredMarkets(ctx, log, exchange.NewService(pool))
		log.Info("starz api listening", "addr", cfg.Addr, "env", cfg.Env, "mode", "virtual-credits")
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			return err
		}
		return nil
	}
	return fmt.Errorf("unknown command %q (serve | migrate | create-user | seed)", cmd)
}

// closeExpiredMarkets closes trading on markets whose close time has passed, once at
// startup and then every 30 seconds until ctx is cancelled.
func closeExpiredMarkets(ctx context.Context, log *slog.Logger, ex *exchange.Service) {
	t := time.NewTicker(30 * time.Second)
	defer t.Stop()
	for {
		if n, err := ex.CloseExpired(ctx); err != nil {
			if ctx.Err() == nil {
				log.Error("auto-close markets", "err", err)
			}
		} else if n > 0 {
			log.Info("auto-closed markets", "count", n)
		}
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}
