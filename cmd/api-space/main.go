package main

import (
	"context"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"api-space-go/internal/config"
	"api-space-go/internal/db"
	"api-space-go/internal/server"
	"api-space-go/web"
)

func main() {
	cfg, err := config.Load()
	if err != nil {
		log.Fatalf("[api-space] config error: %v", err)
	}

	conn, err := db.Open(cfg.DatabasePath)
	if err != nil {
		log.Fatalf("[api-space] database error: %v", err)
	}
	defer conn.Close()

	staticFS, err := web.DistFS()
	if err != nil {
		log.Printf("[api-space] warning: embedded web dist unavailable: %v", err)
	}

	handler := server.New(server.Options{
		Config:   cfg,
		DB:       conn,
		StaticFS: staticFS,
	})

	addr := fmt.Sprintf("%s:%d", cfg.Host, cfg.Port)
	httpServer := &http.Server{
		Addr:              addr,
		Handler:           handler,
		ReadHeaderTimeout: 15 * time.Second,
		IdleTimeout:       120 * time.Second,
	}

	go func() {
		domains := make([]string, len(cfg.AllowedEmailDomains))
		for i, d := range cfg.AllowedEmailDomains {
			domains[i] = "@" + d
		}
		emailMode := cfg.EmailAPIURL
		if emailMode == "" {
			emailMode = "(dev console mode)"
		}
		webMode := "(embedded in binary)"
		if cfg.WebDistDir != "" {
			webMode = cfg.WebDistDir
		}

		fmt.Println("")
		fmt.Println("  API Space (Go Single Binary)")
		fmt.Printf("  Listening:      http://%s\n", addr)
		fmt.Printf("  Database:       %s\n", cfg.DatabasePath)
		fmt.Printf("  Allowed Domain: %s\n", strings.Join(domains, ", "))
		fmt.Printf("  Email Gateway:  %s\n", emailMode)
		fmt.Printf("  Web Frontend:   %s\n", webMode)
		fmt.Println("")

		if err := httpServer.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("[api-space] server error: %v", err)
		}
	}()

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, syscall.SIGTERM, syscall.SIGINT)
	sig := <-stop
	log.Printf("[api-space] received %s, shutting down gracefully...", sig)

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = httpServer.Shutdown(ctx)
}
