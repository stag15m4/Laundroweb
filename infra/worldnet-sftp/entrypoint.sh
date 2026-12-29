#!/bin/sh
set -eu

# Refuse to start if persistent storage is missing.
if ! mountpoint -q /data; then
    echo "Worldnet SFTP: persistent volume must be mounted at /data" >&2
    exit 1
fi
chown root:root /data
chmod 0755 /data
install -d -m 0700 -o root -g root /data/hostkeys
install -d -m 0755 -o root -g root /data/jail
install -d -m 0700 -o worldnet -g worldnet /data/jail/incoming
install -d -m 0755 -o root -g root /run/sshd /etc/ssh/authorized_keys

hostkey=/data/hostkeys/ssh_host_rsa_key
if [ ! -f "$hostkey" ]; then
    ssh-keygen -q -t rsa -b 3072 -N '' -f "$hostkey"
fi
chmod 0600 "$hostkey"
ssh-keygen -y -f "$hostkey" > "$hostkey.pub"

authfile=/etc/ssh/authorized_keys/worldnet
umask 077
: > "$authfile"
if [ -n "${WORLDNET_PUBLIC_KEY:-}" ]; then
    # Accept exactly one plain public key, not directives or private material.
    case "$WORLDNET_PUBLIC_KEY" in
        ssh-rsa\ *|ssh-ed25519\ *) ;;
        *) echo "WORLDNET_PUBLIC_KEY must be an RSA or Ed25519 public key" >&2; exit 1 ;;
    esac
    if [ "$(printf '%s\n' "$WORLDNET_PUBLIC_KEY" | wc -l)" -ne 1 ]; then
        echo "WORLDNET_PUBLIC_KEY must be a single line" >&2
        exit 1
    fi
    printf '%s\n' "$WORLDNET_PUBLIC_KEY" > "$authfile"
    ssh-keygen -l -f "$authfile" >/dev/null
else
    echo "Worldnet SFTP: no client public key configured; all logins denied"
fi
chown root:root "$authfile"
chmod 0644 "$authfile"

# The host public key is safe to log and allows out-of-band pinning.
printf 'WORLDNET_HOST_PUBLIC_KEY='
cat "$hostkey.pub"
ssh-keygen -l -f "$hostkey.pub"
/usr/sbin/sshd -t -f /etc/ssh/sshd_config
exec /usr/sbin/sshd -D -e -f /etc/ssh/sshd_config
