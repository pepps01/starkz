// Package audit writes the append-only audit trail for security-relevant and financial actions.
package audit

import (
	"context"
	"encoding/json"

	"github.com/google/uuid"

	"github.com/starz/exchange/internal/platform/db"
)

type Entry struct {
	ActorID    *uuid.UUID
	Action     string
	EntityType string
	EntityID   string
	Details    map[string]any
	IP         string
}

// Log writes an audit record. Pass the surrounding transaction so the record commits
// (or rolls back) together with the action it describes.
func Log(ctx context.Context, q db.Querier, e Entry) error {
	details := e.Details
	if details == nil {
		details = map[string]any{}
	}
	b, err := json.Marshal(details)
	if err != nil {
		return err
	}
	_, err = q.Exec(ctx, `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, details, ip) VALUES ($1,$2,$3,$4,$5,NULLIF($6,''))`,
		e.ActorID, e.Action, e.EntityType, e.EntityID, b, e.IP)
	return err
}
