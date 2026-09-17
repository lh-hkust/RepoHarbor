# Remote Deployment Security Roadmap

## Overview
RepoHarbor is currently designed as a local tool. This roadmap outlines security hardening needed before supporting remote/Docker deployment.

## Required Hardening

### 1. API Authentication Middleware
- Implement bearer token or session cookie authentication as an Axum middleware layer
- Add `AUTH_TOKEN` environment variable for Docker deployments
- All endpoints require authentication except `/api/health`

### 2. Rate Limiting
- Add `tower::limit::rate` middleware to prevent abuse
- Configurable rate limits per endpoint

### 3. Security Headers
- X-Content-Type-Options: nosniff
- X-Frame-Options: DENY
- Content-Security-Policy: default-src 'self'
- Strict-Transport-Security (when HTTPS is configured)

### 4. Input Size Limits
- Add `DefaultBodyLimit` layer (10MB max) to prevent DoS

### 5. Docker Base Image Pinning
- Pin Docker base images by SHA256 digest instead of tag

### 6. HSTS Header
- Add HSTS header when HTTPS is configured

### 7. Platform Token Encryption
- Encrypt platform tokens at rest using OS keyring or AES-GCM
- Remove tokens from git URLs, use git credential helpers instead

### 8. SSRF Protection
- Validate download URLs match expected platform domains (github.com, etc.)
