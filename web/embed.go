package web

import (
	"embed"
	"io/fs"
)

//go:embed all:dist
var embeddedFiles embed.FS

func DistFS() (fs.FS, error) {
	return fs.Sub(embeddedFiles, "dist")
}
