package platform

import (
	"net/http"
	"time"

	"gorm.io/gorm"
)

// T050 seam (delete this file when c2/t050 is merged).
//
// External shared channels are switched by a tenant flag of T050's
// connect_tenant_features table (migration 95). T050 is not merged into this
// branch yet, so this file carries the same model, the same read helper, the
// same gate and the same two routes, limited to the one flag T052 adds. On
// merge, T050's definitions replace all of it and only this remains to do:
// append featureExternalChannels to tenantFeatureNames, add "externalChannels"
// to the features object of readTenantFeatures, and carry the two hooks of
// writeTenantFeature below over into T050's: tenantFeatureApproved before a
// flag is stored, and endCompanyExternalGrants (with its after-commit step)
// when external_channels goes off.

var tenantFeatureNames = []string{featureExternalChannels}

// ConnectTenantFeature is one tenant flag. No row means off.
type ConnectTenantFeature struct {
	CompanyID string    `gorm:"primaryKey;size:80"`
	Feature   string    `gorm:"primaryKey;size:40"`
	Enabled   bool      `gorm:"not null;default:false"`
	Version   int64     `gorm:"not null;default:0"`
	UpdatedBy string    `gorm:"size:80;not null"`
	UpdatedAt time.Time `gorm:"not null"`
}

// tenantFeatureOn reads a tenant flag (fail closed: no row is off).
func tenantFeatureOn(tx *gorm.DB, cid, feature string) (bool, error) {
	var row ConnectTenantFeature
	e := tx.Where("company_id=? AND feature=?", cid, feature).Limit(1).Find(&row).Error
	return row.Enabled, e
}

// requireFeature is the uniform flag gate: the same 404 as an outsider.
func requireFeature(tx *gorm.DB, cid, feature string) error {
	on, e := tenantFeatureOn(tx, cid, feature)
	if e != nil {
		return e
	}
	if !on {
		return missing()
	}
	return nil
}

func (s *Server) readTenantFeatures(w http.ResponseWriter, r *http.Request) error {
	on, manage := false, false
	if e := s.withCommunicationRead(r, func(tx *gorm.DB, a *conversationScope) error {
		manage = leadership(a.CompanyRole)
		var e error
		on, e = tenantFeatureOn(tx, a.CompanyID, featureExternalChannels)
		return e
	}); e != nil {
		return e
	}
	out := map[string]any{"features": map[string]bool{"externalChannels": on}, "canManage": manage}
	if manage {
		out["flags"] = map[string]bool{featureExternalChannels: on}
	}
	return respond(w, 200, out)
}

func (s *Server) writeTenantFeature(w http.ResponseWriter, r *http.Request) error {
	feature := r.PathValue("feature")
	var input struct {
		Enabled bool `json:"enabled"`
	}
	if e := decode(w, r, &input); e != nil {
		return e
	}
	var row ConnectTenantFeature
	afterCommit := func() {}
	if e := s.withCommunicationTransaction(r, nil, func(tx *gorm.DB, a *conversationScope) error {
		if !in(feature, tenantFeatureNames...) {
			return missing()
		}
		if !leadership(a.CompanyRole) {
			return denied()
		}
		if e := lockCommunicationRow(tx, "UPDATE").Where("company_id=? AND feature=?", a.CompanyID, feature).Limit(1).Find(&row).Error; e != nil {
			return e
		}
		if row.Enabled == input.Enabled {
			return nil
		}
		if input.Enabled {
			if e := s.tenantFeatureApproved(feature); e != nil {
				return e
			}
		}
		before := map[string]any{"enabled": row.Enabled}
		row = ConnectTenantFeature{CompanyID: a.CompanyID, Feature: feature, Enabled: input.Enabled, Version: row.Version + 1, UpdatedBy: a.UserID, UpdatedAt: time.Now().UTC()}
		if e := tx.Save(&row).Error; e != nil {
			return e
		}
		if feature == featureExternalChannels && !input.Enabled {
			var e error
			if afterCommit, e = s.endCompanyExternalGrants(tx, a.CompanyID, a.UserID, row.UpdatedAt); e != nil {
				return e
			}
		}
		return connectAudit(tx, a.CompanyID, a.UserID, "feature:"+feature, "tenant_feature_changed", before, map[string]any{"enabled": input.Enabled, "version": row.Version})
	}); e != nil {
		return e
	}
	afterCommit()
	return respond(w, 200, map[string]any{"feature": feature, "enabled": input.Enabled, "version": row.Version})
}

func (s *Server) tenantFeatureRoutes() {
	s.route("GET /api/companies/{cid}/connect/v2/features", s.readTenantFeatures)
	s.route("PUT /api/companies/{cid}/connect/v2/features/{feature}", s.writeTenantFeature)
}
