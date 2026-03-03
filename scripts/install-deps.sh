#!/usr/bin/env bash
# Install system dependencies required by Linux Capture.
# Supports Debian/Ubuntu (apt) and Fedora/RHEL (dnf/yum).

set -e

DEPS_APT=(wmctrl ffmpeg x11-utils x11-xserver-utils)
DEPS_DNF=(wmctrl ffmpeg xorg-x11-utils xorg-x11-server-utils)

install_apt() {
  echo "Detected apt — installing dependencies..."
  sudo apt-get update -qq
  sudo apt-get install -y "${DEPS_APT[@]}"
}

install_dnf() {
  echo "Detected dnf — installing dependencies..."
  sudo dnf install -y "${DEPS_DNF[@]}"
}

install_yum() {
  echo "Detected yum — installing dependencies..."
  sudo yum install -y "${DEPS_DNF[@]}"
}

if command -v apt-get &>/dev/null; then
  install_apt
elif command -v dnf &>/dev/null; then
  install_dnf
elif command -v yum &>/dev/null; then
  install_yum
else
  echo "Unsupported package manager. Please install manually: wmctrl ffmpeg xdpyinfo xrandr"
  exit 1
fi

echo "All dependencies installed."
