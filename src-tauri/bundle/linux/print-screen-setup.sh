#!/bin/sh
# Bind (or unbind) the Print Screen key so it opens Linux Capture.
#
# Usage:
#   print-screen-setup.sh install          bind Print for the current user
#   print-screen-setup.sh remove           restore the previous Print binding
#   print-screen-setup.sh status           show the binding state for this user
#   print-screen-setup.sh apply-sessions   (root) install for every active
#                                          graphical login session
#   print-screen-setup.sh remove-sessions  (root) remove for every session
#
# GNOME and Cinnamon get a gsettings custom keybinding (which overrides the
# desktop's built-in screenshot UI while installed). XFCE gets an xfconf
# command entry; the previous command is saved and restored on remove. KDE
# Plasma and other desktops are not scripted: the exact steps to configure in
# System Settings are printed instead.
#
# The script is idempotent and only ever touches its own keybinding entry,
# never other shortcuts the user has configured.

set -u

APP_COMMAND="/usr/bin/linux-capture --screenshot"
MARKER_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/linux-capture"
MARKER="$MARKER_DIR/print-screen-installed"
GNOME_BASE="org.gnome.settings-daemon.plugins.media-keys"
GNOME_ENTRY="/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/linux-capture-screenshot/"
XFCE_PROP="/commands/custom/Print"

say() { printf '%s\n' "$*"; }

detect_desktop() {
    # Normalise XDG_CURRENT_DESKTOP (e.g. "ubuntu:GNOME", "X-Cinnamon")
    # into one of: gnome cinnamon xfce kde other
    local raw upper
    raw="${XDG_CURRENT_DESKTOP:-${DESKTOP_SESSION:-}}"
    upper=$(printf '%s' "$raw" | tr '[:lower:]' '[:upper:]')
    case "$upper" in
        *CINNAMON*) echo cinnamon ;;
        *GNOME*) echo gnome ;;
        *XFCE*) echo xfce ;;
        *KDE*|*PLASMA*) echo kde ;;
        *) echo other ;;
    esac
}

manual_hint() {
    say "Desktop '$1' is not configured automatically."
    say "To use Print Screen with Linux Capture, open your desktop's"
    say "keyboard settings and bind the Print key to:"
    say "  $APP_COMMAND"
}

# ── GNOME / Cinnamon (gsettings) ─────────────────────────────────────────────

gnome_list() { gsettings get "$GNOME_BASE" custom-keybindings; }

gnome_is_installed() {
    gnome_list 2>/dev/null | grep -q "linux-capture-screenshot"
}

gnome_install() {
    gnome_is_installed && return 0
    local list new
    list=$(gnome_list) || return 1
    # dconf often annotates the value with a type tag: "@as ['a']" vs "['a']"
    list=${list#@as }
    case "$list" in
        "[]"|"") new="['$GNOME_ENTRY']" ;;
        *) new="${list%\]}, '$GNOME_ENTRY']" ;;
    esac
    gsettings set "$GNOME_BASE" custom-keybindings "$new" &&
    gsettings set "$GNOME_BASE.custom-keybinding:$GNOME_ENTRY" name "Linux Capture Screenshot" &&
    gsettings set "$GNOME_BASE.custom-keybinding:$GNOME_ENTRY" command "$APP_COMMAND" &&
    gsettings set "$GNOME_BASE.custom-keybinding:$GNOME_ENTRY" binding "Print"
}

gnome_remove() {
    gnome_is_installed || return 0
    # Drop our entry from the list; Print then falls back to whatever the
    # desktop did before (another custom binding or the built-in UI).
    local list new
    list=$(gnome_list) || return 1
    new=$(printf '%s' "$list" | sed "s|, '$GNOME_ENTRY'||; s|'$GNOME_ENTRY', ||; s|'$GNOME_ENTRY'||")
    gsettings set "$GNOME_BASE" custom-keybindings "$new"
    # Also clear the entry's own keys so no stale binding lingers
    gsettings reset "$GNOME_BASE.custom-keybinding:$GNOME_ENTRY" name 2>/dev/null
    gsettings reset "$GNOME_BASE.custom-keybinding:$GNOME_ENTRY" command 2>/dev/null
    gsettings reset "$GNOME_BASE.custom-keybinding:$GNOME_ENTRY" binding 2>/dev/null
    return 0
}

# ── XFCE (xfconf) ────────────────────────────────────────────────────────────

xfce_install() {
    local old=""
    [ -f "$MARKER.xfce" ] || {
        old=$(xfconf-query -c xfce4-keyboard-shortcuts -p "$XFCE_PROP" 2>/dev/null) || old=""
        mkdir -p "$MARKER_DIR"
        printf '%s' "$old" > "$MARKER.xfce"
    }
    xfconf-query -c xfce4-keyboard-shortcuts -p "$XFCE_PROP" --create -t string -s "$APP_COMMAND"
}

xfce_remove() {
    if [ -f "$MARKER.xfce" ]; then
        local old
        old=$(cat "$MARKER.xfce")
        rm -f "$MARKER.xfce"
        if [ -n "$old" ]; then
            xfconf-query -c xfce4-keyboard-shortcuts -p "$XFCE_PROP" -s "$old" 2>/dev/null
        else
            xfconf-query -c xfce4-keyboard-shortcuts -p "$XFCE_PROP" -r 2>/dev/null
        fi
    fi
    return 0
}

# ── per-user entry points ────────────────────────────────────────────────────

user_install() {
    local de
    de=$(detect_desktop)
    case "$de" in
        gnome|cinnamon)
            if gnome_install; then
                mkdir -p "$MARKER_DIR"; touch "$MARKER"
                say "Print Screen now opens Linux Capture (custom gsettings keybinding)."
            else
                say "Could not set the gsettings keybinding."
                manual_hint "$de"; return 1
            fi
            ;;
        xfce)
            if command -v xfconf-query >/dev/null 2>&1 && xfce_install; then
                touch "$MARKER"
                say "Print Screen now opens Linux Capture (XFCE keyboard shortcut)."
            else
                say "Could not set the XFCE shortcut."
                manual_hint "xfce"; return 1
            fi
            ;;
        *) manual_hint "$de"; return 2 ;;
    esac
}

user_remove() {
    local de
    de=$(detect_desktop)
    case "$de" in
        gnome|cinnamon) gnome_remove ;;
        xfce) xfce_remove ;;
    esac
    rm -f "$MARKER"
    say "Print Screen binding restored."
}

user_status() {
    local de state
    de=$(detect_desktop)
    state="not configured"
    case "$de" in
        gnome|cinnamon) gnome_is_installed && state="configured" ;;
        xfce) [ -f "$MARKER" ] && state="configured" ;;
        *) state="manual setup required" ;;
    esac
    say "$state ($de)"
}

# ── root entry points: run for every active graphical session ────────────────

for_each_session() {
    # $1 = user-mode action (install|remove)
    local action="$1" sess uid user type state desktop home
    command -v loginctl >/dev/null 2>&1 || {
        say "loginctl not available; run as your desktop user:"
        say "  sh $0 $action"
        return 1
    }
    loginctl list-sessions --no-legend | while read -r sess _uid _user _; do
        [ -n "${sess:-}" ] || continue
        uid=$(loginctl show-session "$sess" -p User 2>/dev/null | awk -F= '{print $2}')
        user=$(loginctl show-session "$sess" -p Name 2>/dev/null | awk -F= '{print $2}')
        type=$(loginctl show-session "$sess" -p Type 2>/dev/null | awk -F= '{print $2}')
        state=$(loginctl show-session "$sess" -p State 2>/dev/null | awk -F= '{print $2}')
        desktop=$(loginctl show-session "$sess" -p Desktop 2>/dev/null | awk -F= '{print $2}')
        # Graphical sessions are type x11/wayland ("graphical" is a class,
        # not a type) — skip text/tty logins
        case "$type" in
            x11|wayland) ;;
            *) continue ;;
        esac
        [ "$state" = "active" ] || continue
        [ -n "${user:-}" ] || continue
        # Older systemd leaves Desktop empty: infer the session's desktop
        # from its shell process
        if [ -z "$desktop" ]; then
            if pgrep -u "$user" -x gnome-shell >/dev/null 2>&1; then desktop=GNOME
            elif pgrep -u "$user" -x xfce4-session >/dev/null 2>&1; then desktop=XFCE
            elif pgrep -u "$user" -x plasmashell >/dev/null 2>&1; then desktop=KDE
            elif pgrep -u "$user" -x cinnamon >/dev/null 2>&1; then desktop=X-Cinnamon
            fi
        fi
        home=$(getent passwd "$user" | cut -d: -f6)
        say "[$action] user $user (session $sess, desktop ${desktop:-unknown})"
        runuser -u "$user" -- env \
            HOME="$home" \
            XDG_CONFIG_HOME="$home/.config" \
            XDG_RUNTIME_DIR="/run/user/$uid" \
            DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/$uid/bus" \
            XDG_CURRENT_DESKTOP="${desktop:-${XDG_CURRENT_DESKTOP:-}}" \
            sh "$0" "$action"
    done
}

case "${1:-}" in
    install) user_install ;;
    remove) user_remove ;;
    status) user_status ;;
    apply-sessions) for_each_session install ;;
    remove-sessions) for_each_session remove ;;
    *)
        say "Usage: $0 {install|remove|status|apply-sessions|remove-sessions}"
        exit 64
        ;;
esac
