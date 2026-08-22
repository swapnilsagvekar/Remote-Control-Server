# Deploy — Oracle Cloud Always Free

## What this creates

| File | Purpose |
|------|---------|
| `setup-oracle.sh` | Installs Node 20, builds app into `/opt/rc-server`, systemd, UFW, optional Caddy |
| `rc-server.service` | systemd unit |
| `Caddyfile` | HTTPS reverse proxy → `127.0.0.1:3000` |
| `env.production.example` | Production `.env` template |

## On the VM (Ubuntu 22.04)

1. OCI: open ingress **22**, **80**, **443** (and **3000** only if testing without a domain).
2. Copy this repo to the VM (scp/rsync/git), then:

```bash
cd Remote-Control-Server
# With a domain (A record → public IP):
sudo DOMAIN=rc.yourdomain.com bash deploy/setup-oracle.sh

# IP-only test (no TLS yet):
sudo bash deploy/setup-oracle.sh
```

3. In Master/Host apps → **Server URL**:
   - `https://rc.yourdomain.com` or
   - `http://YOUR_PUBLIC_IP:3000` (open OCI+UFW port 3000)

## Updates

```bash
cd /path/to/Remote-Control-Server   # updated git checkout
sudo bash deploy/setup-oracle.sh
```

## Useful commands

```bash
sudo systemctl status rc-server
sudo journalctl -u rc-server -f
sudo nano /opt/rc-server/.env
```
