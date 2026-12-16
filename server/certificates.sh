#!/bin/bash
set -eu
umask 077
mkdir -p private
cd private
ip=$(ipconfig getifaddr en0)
host=$(scutil --get LocalHostName).local
tmp=$(mktemp -d)
trap 'rm -f "$tmp/ca.key"; rmdir "$tmp"' EXIT
openssl req -new -x509 -newkey rsa:3072 -nodes -days 365 -keyout "$tmp/ca.key" -out ca.pem -subj "/CN=Poke Local CA" -addext "basicConstraints=critical,CA:TRUE,pathlen:0" -addext "keyUsage=critical,keyCertSign,cRLSign"
openssl x509 -in ca.pem -outform der -out Poke.cer
openssl req -new -newkey rsa:2048 -nodes -keyout server.key -out server.csr -subj "/CN=$host"
printf 'subjectAltName=DNS:%s,IP:%s\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n' "$host" "$ip" > extensions
openssl x509 -req -in server.csr -CA ca.pem -CAkey "$tmp/ca.key" -days 365 -extfile extensions -out server.pem
openssl rand -hex 16 > password.txt
