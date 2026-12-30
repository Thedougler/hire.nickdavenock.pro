// Command portfolio serves hire.nickdavenock.pro: the Astro build embedded in the binary, plus a small API for the
// page's live figure, real user monitoring and the contact form.
//
// Two listeners: the site on -addr (what the gateway and tunnel reach) and -admin for /healthz and /metrics (what
// Prometheus and the kubelet reach), so metrics never face the internet.
package main

import (
	"context"
	"embed"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"sync"
	"syscall"
	"time"
)

//go:embed all:dist
var embedded embed.FS

type config struct {
	addr, admin     string
	alertmanagerURL string
	prometheusURL   string
}

func main() {
	var cfg config
	smoke := flag.Bool("smoke", false, "start the server on loopback, check that it answers correctly, and exit")
	flag.StringVar(&cfg.addr, "addr", ":8080", "site listener")
	flag.StringVar(&cfg.admin, "admin", ":9090", "health and metrics listener")
	flag.StringVar(&cfg.alertmanagerURL, "alertmanager", os.Getenv("ALERTMANAGER_URL"), "Alertmanager base URL for contact messages; when empty, the form says the message didn't send")
	flag.StringVar(&cfg.prometheusURL, "prometheus", os.Getenv("PROMETHEUS_URL"), "Prometheus base URL for the public figures; empty disables them")
	flag.Parse()

	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	site, err := fs.Sub(embedded, "dist")
	if err != nil {
		logger.Error("embedded site missing", "err", err)
		os.Exit(1)
	}

	if *smoke {
		if err := runSmoke(site); err != nil {
			fmt.Fprintln(os.Stderr, "smoke: FAIL:", err)
			os.Exit(1)
		}
		fmt.Println("smoke: ok")
		return
	}

	app, err := newApp(cfg, site, logger)
	if err != nil {
		logger.Error("start", "err", err)
		os.Exit(1)
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	servers := []*http.Server{newServer(cfg.addr, app.siteHandler()), newServer(cfg.admin, app.adminHandler())}
	errs := make(chan error, len(servers))
	for _, s := range servers {
		go func(s *http.Server) {
			logger.Info("listening", "addr", s.Addr)
			if err := s.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
				errs <- err
			}
		}(s)
	}
	select {
	case <-ctx.Done():
	case err := <-errs:
		logger.Error("listener failed", "err", err)
	}
	// Graceful shutdown: take no more requests and exit once the in-flight ones have finished. The kubelet ends a pod
	// that is still running after its termination grace period; stop() makes a second signal end the process at once
	// anywhere else.
	stop()
	drain(servers)
}

// drain closes every server's listener at once, then returns when all their in-flight requests have finished.
func drain(servers []*http.Server) {
	var wg sync.WaitGroup
	for _, s := range servers {
		wg.Go(func() { _ = s.Shutdown(context.Background()) })
	}
	wg.Wait()
}

func newServer(addr string, h http.Handler) *http.Server {
	return &http.Server{
		Addr:              addr,
		Handler:           h,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       120 * time.Second,
		MaxHeaderBytes:    32 << 10,
		BaseContext:       func(net.Listener) context.Context { return context.Background() },
	}
}
