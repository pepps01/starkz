// Package config loads runtime configuration from the environment.
package config

import (
	"crypto/sha256"
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"
)

type Config struct {
	Addr           string
	DatabaseURL    string
	SessionTTL     time.Duration
	SecretKey      [32]byte // AES-256 key for encrypting TOTP secrets (derived from STARZ_SECRET_KEY)
	AllowedOrigins []string
	DemoGrantKobo  int64 // virtual credits granted on signup
	Env            string
}

func Load() (Config, error) {
	c := Config{
		Addr:           get("STARZ_ADDR", ":8080"),
		DatabaseURL:    get("DATABASE_URL", "postgres://starz:starz_dev_password@localhost:5433/starz?sslmode=disable"),
		SessionTTL:     7 * 24 * time.Hour,
		AllowedOrigins: strings.Split(get("STARZ_ALLOWED_ORIGINS", "http://localhost:3000,http://localhost:8081"), ","),
		DemoGrantKobo:  25_000_000, // ₦250,000.00
		Env:            get("STARZ_ENV", "development"),
	}
	// Render, Railway, Fly etc. assign the listen port via $PORT.
	if p := os.Getenv("PORT"); p != "" && os.Getenv("STARZ_ADDR") == "" {
		c.Addr = ":" + p
	}
	secret := os.Getenv("STARZ_SECRET_KEY")
	if secret == "" {
		if c.Env == "production" {
			return c, fmt.Errorf("STARZ_SECRET_KEY must be set in production")
		}
		secret = "dev-only-insecure-secret-change-me"
	}
	c.SecretKey = sha256.Sum256([]byte(secret))
	if v := os.Getenv("STARZ_DEMO_GRANT_NAIRA"); v != "" {
		n, err := strconv.ParseInt(v, 10, 64)
		if err != nil || n < 0 {
			return c, fmt.Errorf("STARZ_DEMO_GRANT_NAIRA must be a non-negative integer")
		}
		c.DemoGrantKobo = n * 100
	}
	return c, nil
}

func get(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}
