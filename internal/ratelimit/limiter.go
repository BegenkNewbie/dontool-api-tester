package ratelimit

import (
	"math"
	"sync"
	"time"
)

type bucket struct {
	count   int
	resetAt time.Time
}

type Limiter struct {
	mu          sync.Mutex
	maxRequests int
	window      time.Duration
	buckets     map[string]*bucket
}

func New(maxRequests int, window time.Duration) *Limiter {
	return &Limiter{
		maxRequests: maxRequests,
		window:      window,
		buckets:     make(map[string]*bucket),
	}
}

func (l *Limiter) Check(key string) (allowed bool, retryAfterSeconds int) {
	now := time.Now()
	l.mu.Lock()
	defer l.mu.Unlock()

	if len(l.buckets) > 5000 {
		for k, b := range l.buckets {
			if !b.resetAt.After(now) {
				delete(l.buckets, k)
			}
		}
	}

	b, ok := l.buckets[key]
	if !ok || !b.resetAt.After(now) {
		l.buckets[key] = &bucket{count: 1, resetAt: now.Add(l.window)}
		return true, 0
	}

	if b.count >= l.maxRequests {
		sec := int(math.Ceil(time.Until(b.resetAt).Seconds()))
		if sec < 1 {
			sec = 1
		}
		return false, sec
	}

	b.count++
	return true, 0
}
