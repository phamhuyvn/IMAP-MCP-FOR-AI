# Test-only IMAP server. Never used in production.
FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends dovecot-imapd && rm -rf /var/lib/apt/lists/* \
  && groupadd -g 5000 vmail && useradd -u 5000 -g vmail -d /var/mail/vhome vmail && install -d -o vmail -g vmail /var/mail
COPY dovecot.conf /etc/dovecot/dovecot.conf
COPY users /etc/dovecot/users
EXPOSE 143 993
CMD ["dovecot", "-F", "-c", "/etc/dovecot/dovecot.conf"]
