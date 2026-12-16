package platform

import (
	"encoding/json"

	"gorm.io/gorm"
)

// Member call identities (T037 fix 1).
//
// A participant's identity, name and metadata are visible to everyone in the
// provider room, meeting guests included. So a member's call grant carries:
//   - an opaque per-grant identity ("m_" + 128 random bits), mapped to the
//     user, device and grant only server-side (communication_call_grants
//     .identity, the column provider cleanup jobs and T028's webhook mapping
//     already match by equality);
//   - the member's display name as the participant name;
//   - no metadata: the transport finds the grant by its identity
//     (memberCallGrant), so no grant, user, device or company id is ever
//     shown to other participants.
//
// Guest grants keep their own identity space ("guest." prefix, see
// meeting_guests.go) and are never found by these functions.

const memberCallIdentityPrefix = "m_"

// newMemberCallIdentity mints the provider identity of one member grant.
func newMemberCallIdentity() string { return newID("m") }

// memberCallDisplayName is the name other participants see for a member.
func memberCallDisplayName(tx *gorm.DB, userID string) (string, error) {
	var u User
	if e := tx.Select("id", "name").Where("id=?", userID).Limit(1).Find(&u).Error; e != nil {
		return "", e
	}
	return u.Name, nil
}

// callGrantByIdentity maps a provider participant identity in a call to its
// active member grant (gorm.ErrRecordNotFound when there is none).
func callGrantByIdentity(tx *gorm.DB, companyID, callID, identity string) (CommunicationCallGrant, error) {
	var grant CommunicationCallGrant
	if identity == "" {
		return grant, gorm.ErrRecordNotFound
	}
	e := tx.First(&grant, "company_id=? AND call_id=? AND identity=? AND active=?", companyID, callID, identity, true).Error
	return grant, e
}

// memberCallGrantRef reads which grant a member call token names. Tokens
// minted before this change (and the claims the server builds for its own
// cleanup checks) name it in metadata; current tokens have no metadata and
// are resolved by identity (byIdentity). A guest token, or unreadable
// metadata, names no member grant.
func memberCallGrantRef(claims liveKitClaims) (grantID string, byIdentity bool, ok bool) {
	if claims.Metadata == "" {
		return "", true, claims.Subject != ""
	}
	var metadata struct {
		GrantID string `json:"schachGrant"`
		Guest   bool   `json:"schachGuest"`
	}
	if json.Unmarshal([]byte(claims.Metadata), &metadata) != nil || metadata.Guest {
		return "", false, false
	}
	if metadata.GrantID == "" {
		return "", true, claims.Subject != ""
	}
	return metadata.GrantID, false, true
}

// memberCallGrant loads the active member grant a call token names.
func memberCallGrant(tx *gorm.DB, claims liveKitClaims, companyID, callID string) (CommunicationCallGrant, error) {
	grantID, byIdentity, ok := memberCallGrantRef(claims)
	if !ok {
		return CommunicationCallGrant{}, gorm.ErrRecordNotFound
	}
	if byIdentity {
		return callGrantByIdentity(tx, companyID, callID, claims.Subject)
	}
	var grant CommunicationCallGrant
	e := tx.First(&grant, "id=? AND company_id=? AND call_id=? AND active=?", grantID, companyID, callID, true).Error
	return grant, e
}
