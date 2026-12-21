#!/bin/bash
set -eu
interface=$(/sbin/route -n get -inet default | /usr/bin/awk '/interface:/{print $2; exit}')
case "$interface" in
  en[0-9]*) /usr/sbin/ipconfig getifaddr "$interface" ;;
  *) /usr/sbin/ipconfig getifaddr en0 ;;
esac
