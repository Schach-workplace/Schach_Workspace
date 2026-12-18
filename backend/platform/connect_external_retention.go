package platform

import "gorm.io/gorm"

// T052 retention (product owner decision of 2026-12-17): an ended external
// guest's personal data (display name and organization; nothing else about
// the person is stored) is removed 90 days after the access ended, unless a
// hold covers it. The row stays, anonymized, so the guest's messages and
// files still resolve to an author ("Former guest"), and the author triggers
// never have to refuse a delete. Who had access is kept permanently in the
// connect: audit rows (invited, accepted, ended, refused), which no
// retention source touches.

const externalGuestDataDays = 90

func externalGuestRetentionSource() retentionSource {
	return retentionSource{Kind: "external_guests", Label: "Ended external guests' names", HeldWith: "messages", Class: retainMessages,
		Table: "connect_external_guests", Age: "connect_external_guests.ended_at",
		Days: func(effectiveRetention) int { return externalGuestDataDays },
		Live: func(db *gorm.DB) *gorm.DB {
			return db.Model(&ConnectExternalGuest{}).Where("connect_external_guests.state=? AND connect_external_guests.ended_at IS NOT NULL AND (connect_external_guests.display_name<>'' OR connect_external_guests.organization<>'')", externalEnded)
		},
		Purge: func(tx *gorm.DB, item retentionItem, _ Conversation) error {
			return tx.Model(&ConnectExternalGuest{}).Where("company_id=? AND id=? AND state=?", item.CompanyID, item.ID, externalEnded).
				Updates(map[string]any{"display_name": "", "organization": ""}).Error
		}}
}
