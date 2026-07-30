# Cloud Ubuntu VPS Deployment Runbook

This guide covers deploying the enterprise-grade **IndHMS** stack on an Ubuntu VPS targeting the domain **IndHMS.indiansoftwareservices.com**.

---

## 1. Domain & Server Configuration

### 1.1 DNS Mapping
Point your domain `IndHMS.indiansoftwareservices.com` to your VPS public IP address by creating an **A Record** in your DNS registrar's dashboard:
- **Type**: `A`
- **Host / Name**: `IndHMS`
- **Value**: `<VPS_PUBLIC_IP>`
- **TTL**: `3600` (1 Hour)

### 1.2 Firewall Setup (Ubuntu UFW)
Configure UFW on your Ubuntu VPS to block unauthorized ports, leaving only secure HTTP/S and custom SSH ports open:
```bash
# Allow standard SSH (or your custom SSH port, e.g., 2200)
sudo ufw allow 22/tcp

# Allow web ports
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp

# Enable firewall
sudo ufw enable

# Check firewall status
sudo ufw status verbose
```

---

## 2. Docker & Environment Installation

### 2.1 Installing Docker on Ubuntu VPS
Execute the following commands to install Docker Engine and Docker Compose:
```bash
# Update local packages
sudo apt update && sudo apt upgrade -y

# Install certificates and dependencies
sudo apt install -y ca-certificates curl gnupg lsb-release

# Add Docker's official GPG key
sudo mkdir -p /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg | sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg

# Set up stable repository
echo \
  "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu \
  $(lsb_release -cs) stable" | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null

# Install Docker Engine and plugins
sudo apt update
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
```

---

## 3. Deployment Steps

### 3.1 Clone & Pull Stack Code
Copy your IndHMS codebase folder (containing `backend`, `frontend`, `nginx`, and `docker-compose.yml`) into a deployment directory, e.g., `/var/www/indhms`:
```bash
sudo mkdir -p /var/www/indhms
sudo chown -R $USER:$USER /var/www/indhms
cd /var/www/indhms
```

### 3.2 Initialize Certbot Mock Directories (For SSL Boot)
Nginx requires the Let's Encrypt directory structure to exist in order to start. Before generating certificate parameters, create placeholder folders:
```bash
mkdir -p ./nginx/certs
mkdir -p ./nginx/certbot
```
Modify `./nginx/conf.d/indhms.conf` temporarily to run only on Port 80 for the initial verification check, or run the following Certbot validation.

### 3.3 Generate Let's Encrypt SSL Certificates
Run a temporary Docker container using Certbot to obtain SSL certificates for `IndHMS.indiansoftwareservices.com`:
```bash
sudo docker run -it --rm --name certbot \
  -v "$(pwd)/nginx/certs:/etc/letsencrypt" \
  -v "$(pwd)/nginx/certbot:/var/www/certbot" \
  certbot/certbot certonly \
  --webroot -w /var/www/certbot \
  -d IndHMS.indiansoftwareservices.com \
  --email admin@indiansoftwareservices.com \
  --agree-tos --no-eff-email
```

Once the run completes successfully:
1. Certbot will save your credentials inside `./nginx/certs/live/IndHMS.indiansoftwareservices.com/`.
2. The Nginx volume mapping in `docker-compose.yml` (`certbot-etc` volume mapped to `/etc/letsencrypt`) will share this certificate automatically.

### 3.4 Spin Up Stack via Docker Compose
Build and run the entire production-grade containerized system in the background:
```bash
docker compose up -d --build
```
This launches:
- PostgreSQL on internal port 5432
- Redis Cache on internal port 6379
- Express API server on local port 5050
- Frontend Nginx static server on local port 80
- Master Nginx edge proxy routing SSL traffic for `IndHMS.indiansoftwareservices.com`

---

## 4. Maintenance & Operations

### 4.1 Viewing Container Logs
To inspect system behavior or debug issues, use `docker logs`:
```bash
# View backend logs
docker logs -f indhms-backend

# View proxy access logs
docker logs -f indhms-nginx
```

### 4.2 Automated SSL Renewal
Create a cron job on your Ubuntu VPS to renew Let's Encrypt certificates automatically every 12 hours:
```bash
# Edit crontab
crontab -e
```
Add the following line to renew and refresh the proxy server:
```cron
0 */12 * * * docker run --rm -v "/var/www/indhms/nginx/certs:/etc/letsencrypt" -v "/var/www/indhms/nginx/certbot:/var/www/certbot" certbot/certbot renew --quiet && docker exec indhms-nginx nginx -s reload
```

### 4.3 Database Backup (PostgreSQL Dump)
To perform an automated backup of the PostgreSQL schema and patient table data:
```bash
docker exec -t indhms-db pg_dumpall -c -U indhms_user > backup_$(date +%F).sql
```
This stores a SQL restoration script on the host filesystem.
