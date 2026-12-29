FROM debian:trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssh-server util-linux \
    && rm -rf /var/lib/apt/lists/* \
    && rm -f /etc/ssh/ssh_host_* \
    && useradd --uid 10001 --no-create-home --home-dir / --shell /usr/sbin/nologin --password '*' worldnet
COPY sshd_config /etc/ssh/sshd_config
COPY entrypoint.sh /usr/local/bin/worldnet-sftp
RUN chmod 0755 /usr/local/bin/worldnet-sftp
EXPOSE 2222
ENTRYPOINT ["/usr/local/bin/worldnet-sftp"]
