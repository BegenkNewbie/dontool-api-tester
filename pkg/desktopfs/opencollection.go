package desktopfs

import (
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

const maxYamlFileBytes = 2 * 1024 * 1024 // 2 MiB per YAML file

func isYamlFile(name string) bool {
	lower := strings.ToLower(name)
	return strings.HasSuffix(lower, ".yml") || strings.HasSuffix(lower, ".yaml")
}

// ReadOpenCollectionDir recursively reads all .yml/.yaml files in rootDir.
func ReadOpenCollectionDir(rootDir string) (map[string]string, error) {
	absRoot, err := filepath.Abs(rootDir)
	if err != nil {
		return nil, err
	}

	files := make(map[string]string)
	err = filepath.WalkDir(absRoot, func(path string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if d.IsDir() {
			base := d.Name()
			if base == ".git" || base == "node_modules" || base == "__MACOSX" {
				return filepath.SkipDir
			}
			return nil
		}
		if !isYamlFile(d.Name()) {
			return nil
		}
		info, infoErr := d.Info()
		if infoErr != nil || info.Size() > maxYamlFileBytes {
			return nil
		}
		raw, readErr := os.ReadFile(path)
		if readErr != nil {
			return readErr
		}
		rel, relErr := filepath.Rel(absRoot, path)
		if relErr != nil {
			return relErr
		}
		files[filepath.ToSlash(rel)] = string(raw)
		return nil
	})
	if err != nil {
		return nil, err
	}
	return files, nil
}

// WriteOpenCollectionDir safely writes relative YAML files under rootDir.
func WriteOpenCollectionDir(rootDir string, files map[string]string) (int, error) {
	absRoot, err := filepath.Abs(rootDir)
	if err != nil {
		return 0, err
	}
	if err := os.MkdirAll(absRoot, 0o755); err != nil {
		return 0, err
	}

	written := 0
	for relPath, content := range files {
		cleaned := filepath.Clean(filepath.FromSlash(strings.TrimLeft(relPath, "/")))
		if cleaned == "." || strings.HasPrefix(cleaned, "..") || filepath.IsAbs(cleaned) {
			return written, fmt.Errorf("invalid relative path: %s", relPath)
		}
		target := filepath.Join(absRoot, cleaned)
		if !strings.HasPrefix(target, absRoot+string(filepath.Separator)) {
			return written, fmt.Errorf("path escapes root directory: %s", relPath)
		}
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			return written, err
		}
		if err := os.WriteFile(target, []byte(content), 0o644); err != nil {
			return written, err
		}
		written++
	}
	return written, nil
}
