package main

import (
	"bytes"
	"strings"
	"testing"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func TestDatabaseLogHidesWhatPeopleSaid(t *testing.T) {
	var out bytes.Buffer
	db, e := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{Logger: databaseLog(&out)})
	if e != nil {
		t.Fatal(e)
	}
	type Sentence struct{ ID, Text string } // the table does not exist
	if e := db.Create(&Sentence{ID: "s1", Text: "the secret price"}).Error; e == nil {
		t.Fatal("stored in a table that is not there")
	}
	db.Where("text=?", "the secret price").First(&Sentence{})
	db.Exec("UPDATE sentences SET text=?", "the secret price")
	if got := out.String(); strings.Count(got, "no such table") != 3 || strings.Contains(got, "secret") {
		t.Fatalf("log: %s", got)
	}
}
