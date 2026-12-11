package platform

import (
	"bytes"
	"errors"
	"image"
	"image/jpeg"
	"image/png"
	"io"
	"mime/multipart"
	"net/http"
	"strconv"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const companyLogoMaxBytes = 2 << 20
const companyLogoMaxDimension = 2048

type CompanyLogo struct {
	CompanyID   string `gorm:"primaryKey;size:80"`
	ContentType string `gorm:"not null"`
	Data        []byte `gorm:"not null"`
}

func (s *Server) companyLogo(w http.ResponseWriter, r *http.Request) error {
	a, err := s.access(r)
	if err != nil {
		return err
	}
	if a.Company.LogoID == "" {
		return missing()
	}
	var logo CompanyLogo
	err = s.db.WithContext(r.Context()).First(&logo, "company_id = ?", a.Company.ID).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return missing()
	}
	if err != nil {
		return err
	}
	w.Header().Set("Content-Type", logo.ContentType)
	w.Header().Set("Content-Length", strconv.Itoa(len(logo.Data)))
	w.Header().Set("Content-Security-Policy", "default-src 'none'; sandbox")
	_, _ = w.Write(logo.Data)
	return nil
}

func logoTooLarge() error {
	return &apiError{413, "logo_too_large", "Choose a company logo no larger than 2 MB.", nil}
}

func readCompanyLogo(w http.ResponseWriter, r *http.Request) (CompanyLogo, error) {
	r.Body = http.MaxBytesReader(w, r.Body, companyLogoMaxBytes+16*1024)
	if err := r.ParseMultipartForm(companyLogoMaxBytes); err != nil {
		var limit *http.MaxBytesError
		if errors.As(err, &limit) || errors.Is(err, multipart.ErrMessageTooLarge) {
			return CompanyLogo{}, logoTooLarge()
		}
		return CompanyLogo{}, invalid("Choose a PNG or JPEG company logo.")
	}
	defer r.MultipartForm.RemoveAll()
	file, _, err := r.FormFile("file")
	if err != nil {
		return CompanyLogo{}, invalid("Choose a PNG or JPEG company logo.")
	}
	defer file.Close()
	original, err := io.ReadAll(io.LimitReader(file, companyLogoMaxBytes+1))
	if err != nil {
		return CompanyLogo{}, err
	}
	if len(original) > companyLogoMaxBytes {
		return CompanyLogo{}, logoTooLarge()
	}
	info, format, err := image.DecodeConfig(bytes.NewReader(original))
	if err != nil || (format != "png" && format != "jpeg") {
		return CompanyLogo{}, invalid("Choose a valid PNG or JPEG image.")
	}
	if info.Width < 1 || info.Height < 1 || info.Width > companyLogoMaxDimension || info.Height > companyLogoMaxDimension {
		return CompanyLogo{}, invalid("Company logos must be at most 2,048 pixels wide and tall.")
	}
	pixels, _, err := image.Decode(bytes.NewReader(original))
	if err != nil {
		return CompanyLogo{}, invalid("The company logo could not be read. Choose another image.")
	}
	// Store a fresh raster image so only the decoded pixels are served to members.
	var data bytes.Buffer
	if format == "png" {
		err = png.Encode(&data, pixels)
	} else {
		err = jpeg.Encode(&data, pixels, &jpeg.Options{Quality: 90})
	}
	if err != nil {
		return CompanyLogo{}, err
	}
	if data.Len() > companyLogoMaxBytes {
		return CompanyLogo{}, logoTooLarge()
	}
	return CompanyLogo{ContentType: "image/" + format, Data: data.Bytes()}, nil
}

func (s *Server) saveCompanyLogo(w http.ResponseWriter, r *http.Request) error {
	a, err := s.access(r)
	if err != nil {
		return err
	}
	if !leadership(a.Member.Role) {
		return denied()
	}
	logo, err := readCompanyLogo(w, r)
	if err != nil {
		return err
	}
	logoID := newID("logo")
	err = s.withAccessTransaction(r, a, func(tx *gorm.DB) error {
		if !leadership(a.Member.Role) {
			return denied()
		}
		logo.CompanyID = a.Company.ID
		if err := tx.Clauses(clause.OnConflict{
			Columns:   []clause.Column{{Name: "company_id"}},
			DoUpdates: clause.AssignmentColumns([]string{"content_type", "data"}),
		}).Create(&logo).Error; err != nil {
			return err
		}
		if err := tx.Model(&Company{}).Where("id = ?", a.Company.ID).Update("logo_id", logoID).Error; err != nil {
			return err
		}
		return audit(tx, a.Company.ID, "", a.User.ID, "company_logo_updated", "Company logo saved.")
	})
	if err != nil {
		return err
	}
	return ok(w, logoID)
}

func (s *Server) deleteCompanyLogo(w http.ResponseWriter, r *http.Request) error {
	a, err := s.access(r)
	if err != nil {
		return err
	}
	err = s.withAccessTransaction(r, a, func(tx *gorm.DB) error {
		if !leadership(a.Member.Role) {
			return denied()
		}
		if a.Company.LogoID == "" {
			return nil
		}
		if err := tx.Where("company_id = ?", a.Company.ID).Delete(&CompanyLogo{}).Error; err != nil {
			return err
		}
		if err := tx.Model(&Company{}).Where("id = ?", a.Company.ID).Update("logo_id", "").Error; err != nil {
			return err
		}
		return audit(tx, a.Company.ID, "", a.User.ID, "company_logo_removed", "Company logo removed.")
	})
	if err != nil {
		return err
	}
	return ok(w, "")
}
