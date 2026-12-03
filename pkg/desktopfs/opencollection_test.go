package desktopfs

import (
	"testing"
)

func TestOpenCollectionDirRoundTrip(t *testing.T) {
	dir := t.TempDir()
	in := map[string]string{
		"opencollection.yml":          "opencollection: 1.0.0\ninfo:\n  name: Demo\n",
		"Orders/folder.yml":           "info:\n  name: Orders\n",
		"Orders/Get-Order.yml":        "info:\n  name: Get Order\n  type: http\n",
		"environments/Production.yml": "name: Production\nvariables: []\n",
	}

	n, err := WriteOpenCollectionDir(dir, in)
	if err != nil || n != len(in) {
		t.Fatalf("WriteOpenCollectionDir failed: n=%d err=%v", n, err)
	}

	out, err := ReadOpenCollectionDir(dir)
	if err != nil {
		t.Fatalf("ReadOpenCollectionDir failed: %v", err)
	}
	if len(out) != len(in) {
		t.Fatalf("expected %d files, got %d", len(in), len(out))
	}
	for k, v := range in {
		if out[k] != v {
			t.Fatalf("mismatch for %s: got %q", k, out[k])
		}
	}

	// Reject path traversal
	if _, err := WriteOpenCollectionDir(dir, map[string]string{"../escape.yml": "bad"}); err == nil {
		t.Fatalf("expected path traversal rejection")
	}
}
