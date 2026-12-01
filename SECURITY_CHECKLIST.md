# Security Configuration Checklist

> **Historical document (10 August 2026).** Superseded by `docs/DPIA.md`,
> `docs/pack/FAILURE_MODES.md`, `docs/MODEL_GOVERNANCE.md` and the model cards.
> Where this file names HIPAA or GDPR, read POPIA: South African law governs
> this platform and no HIPAA or GDPR claim is made. Where it scores readiness as
> a percentage, that scoring was retired (commit `8fe0deb`) because a number
> derived from a checklist is not a measurement. Kept for the record of what
> was found at the time; nothing in it should be cited as current.

## Critical Security Measures

### Authentication & Authorization ✓
- [x] DEBUG_BYPASS_AUTH disabled (set to false)
- [x] Authentication required for protected endpoints
- [x] Role-based access control implemented
- [x] Session timeout configured (24 hours)
- [ ] Two-factor authentication (not yet implemented)
- [ ] Account lockout after failed attempts (not yet implemented)

### Data Protection
- [x] Password hashing with bcrypt
- [x] Input validation and sanitization
- [ ] Database encryption (must be configured in production)
- [ ] Field-level encryption for sensitive data (recommended)
- [ ] Data at rest encryption (must be configured in production)

### Session Security ✓
- [x] Secure cookies (httpOnly: true, sameSite: lax)
- [x] Session timeout (24 hours)
- [x] Session regeneration every 30 minutes
- [x] Session store in database (or memory fallback)
- [ ] Redis session store (recommended for production)

### API Security ✓
- [x] Rate limiting on all endpoints
- [x] Input validation with Zod schemas
- [x] Output sanitization
- [x] CORS properly configured
- [x] Error messages don't leak debug info (in production)

### HTTPS & Transport Security
- [x] HTTPS configuration support
- [x] HSTS header configured
- [x] Cookie secure flag when HTTPS_ONLY=true
- [ ] TLS 1.2+ enforced (must be configured at load balancer/reverse proxy)
- [ ] Certificate pinning (optional but recommended)

### Content Security Policy
- [x] CSP headers configured
- [x] Script-src limited to 'self' in production
- [x] Style-src limited with font sources
- [x] Object-src disabled
- [x] Frame-ancestors disabled
- [x] X-Content-Type-Options: nosniff
- [x] X-Frame-Options: DENY
- [x] X-XSS-Protection enabled
- [x] Referrer-Policy: strict-origin-when-cross-origin

### Database Security
- [ ] Strong password (currently weak in dev config)
- [ ] SSL connections to database (not configured)
- [ ] Dedicated non-admin user (currently using admin)
- [ ] Least privilege access
- [ ] Query parameterization (using Drizzle ORM ✓)
- [ ] No raw SQL queries (enforced by ORM ✓)

### Secrets Management

> **Verified 2026-11-18.** The repository is public, so the "exposed in git"
> claims below were checked rather than assumed. Every commit reachable from
> any ref was searched for OpenAI (`sk-`, `sk-proj-`), Google (`AIza`), GitHub
> (`ghp_`), Stripe, SendGrid, Slack and AWS key formats, RSA/OpenSSH/PKCS#8
> private keys, credentialed `postgres://` URLs, and every value ever assigned
> to `OPENAI_API_KEY`, `TWILIO_AUTH_TOKEN`, `TWILIO_ACCOUNT_SID` and
> `SESSION_SECRET`. **Every match is a placeholder** (`sk-proj-your-…`,
> `YOUR_PRIVATE_KEY…`, `localhost` templates). `.env` itself was never
> committed. GitHub secret scanning reports **0 alerts**.
>
> What this does *not* establish: `git filter-repo` rewrote 28 commits on
> 2026-08-09 (to strip `dataset/`), and this checklist was written the next
> day. Whether a real key existed in the pre-rewrite history cannot be
> determined from this clone — those objects are gone locally, and a sampled
> pre-rewrite SHA is not served by GitHub (422). The search is also
> pattern-based; a secret in an unusual format could escape it.
>
> So: history is clean as far as can be checked, and rotation below is
> **recommended as a precaution, not confirmed done.** Rotate any credential
> that was live on or before 2026-08-10.

- [ ] Rotated credentials that were live on or before 2026-08-10 (precaution — no exposure found in current history; not confirmed done)
- [x] Git history free of real secrets — verified 2026-11-18 (pattern sweep across all refs; GitHub secret scanning 0 alerts)
- [ ] .env files in .gitignore (✓)
- [ ] .env.example template created (✓)
- [ ] No secrets in code (needs audit)
- [ ] Secrets from environment variables only
- [ ] Vault/Secret manager for production (not configured)

### Logging & Monitoring
- [x] Error logging to console
- [ ] Centralized logging (not implemented)
- [ ] Security event logging
- [ ] Audit trail for sensitive operations
- [ ] Monitoring and alerting setup
- [ ] Performance monitoring

### File Uploads
- [ ] File type validation
- [ ] File size limits
- [ ] Virus/malware scanning
- [ ] Secure storage (S3/Cloud storage, not local)
- [ ] Secure download with authentication

### API Keys & Credentials
- [ ] OpenAI API key - rotate as precaution (no real key found in history, 2026-11-18)
- [ ] Twilio credentials - rotate as precaution (only placeholders found in history, 2026-11-18)
- [ ] Google Calendar credentials - rotate as precaution (committed private-key blocks are placeholders, 2026-11-18)
- [ ] Database password - rotate as precaution (no credentialed URL found in history, 2026-11-18). The Supabase project it belonged to was deleted in November 2026.
- [ ] Session secret - production refuses to start with fewer than 64 characters; confirm the deployed value is not a copy of a development one

### Compliance
- [ ] GDPR data deletion support
- [ ] HIPAA compliance (for healthcare data)
- [ ] Data retention policies
- [ ] Privacy policy implemented
- [ ] Terms of service
- [ ] Cookie consent for EU/GDPR

### Dependencies
- [ ] Regular dependency updates
- [ ] Security vulnerability scanning (npm audit)
- [ ] Deprecated package detection
- [ ] License compliance

### Infrastructure & Deployment
- [ ] Production environment variables set
- [ ] Database backups configured
- [ ] Disaster recovery plan
- [ ] Load balancer configuration
- [ ] DDoS protection
- [ ] WAF (Web Application Firewall)

## Immediate Actions Required (Before Production Deployment)

### CRITICAL - Next 24 hours:
1. **Rotate credentials as a precaution** (no compromise found — see the
   2026-11-18 verification under Secrets Management):
   - [ ] Rotate OpenAI API key
   - [ ] Rotate Twilio credentials
   - [ ] Rotate Google Calendar service account key
   - [ ] Rotate database password
   - [ ] Generate new SESSION_SECRET

2. **Git history:** no purge needed. `.env` was never committed, and every
   secret-shaped value in history is a placeholder (verified 2026-11-18). A
   `git filter-repo` rewrite already ran on 2026-08-09 to strip `dataset/`.
   Do **not** force-push a rewrite on the strength of this item: it would
   break every clone and buy nothing.

3. **Verify no other secrets in code:** (pattern sweep 2026-11-18 — see Secrets Management)
   - [x] Search for API keys in source code
   - [x] Search for hardcoded credentials
   - [x] Search for private keys
   - [x] Search for passwords

4. **Update environment configuration:**
   - [ ] Set strong SESSION_SECRET in .env
   - [ ] Verify .env.example has no real values
   - [ ] Ensure .env is in .gitignore

### HIGH - First week:
1. **HTTPS Setup:**
   - [ ] Obtain SSL/TLS certificate (Let's Encrypt or commercial)
   - [ ] Configure HTTPS_ONLY=true
   - [ ] Test HTTPS enforcement
   - [ ] Enable HSTS

2. **Database Security:**
   - [ ] Change database user to non-admin
   - [ ] Set strong password (32+ chars)
   - [ ] Enable SSL connections to database
   - [ ] Restrict database access by IP

3. **Testing & Validation:**
   - [ ] Security penetration testing
   - [ ] OWASP Top 10 audit
   - [ ] Dependency vulnerability scan
   - [ ] Load testing

### MEDIUM - Second week:
1. **Monitoring Setup:**
   - [ ] Configure logging
   - [ ] Set up error tracking
   - [ ] Configure security alerts
   - [ ] Set up uptime monitoring

2. **Documentation:**
   - [ ] Complete API documentation
   - [ ] Create deployment guide
   - [ ] Create incident response procedures
   - [ ] Create admin runbook

## Testing Verification

After making changes, verify:

```bash
# Security headers test
curl -i http://localhost:5000/api/health | grep -E "Content-Security-Policy|Strict-Transport-Security|X-Content-Type"

# Authentication test
curl -i http://localhost:5000/api/scans

# Rate limiting test
for i in {1..10}; do curl -s http://localhost:5000/api/auth/login -X POST -d '{}'; done

# Input validation test
curl -X POST http://localhost:5000/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{"username":"<script>alert(1)</script>","password":"weak","fullName":"Test","email":"test@test.com"}'
```

## Recommended Further Improvements

1. **Implementation of 2FA:**
   - TOTP support
   - SMS backup codes
   - Recovery codes

2. **Advanced Security:**
   - Zero-trust architecture
   - Secrets scanning in CI/CD
   - Automated security testing
   - Dependency scanning

3. **Observability:**
   - Distributed tracing
   - Custom metrics
   - Business intelligence dashboards
   - Error budget tracking

4. **Operational Excellence:**
   - Blue-green deployments
   - Automated rollbacks
   - Chaos engineering
   - Load shedding
