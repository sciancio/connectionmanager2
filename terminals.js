//   ConnectionManager 3 - Simple GUI app for Gnome 3 that provides a menu
//   for initiating SSH/Telnet/Custom Apps connections.
//   Copyright (C) 2011  Stefano Ciancio
//
//   This library is free software; you can redistribute it and/or
//   modify it under the terms of the GNU Library General Public
//   License as published by the Free Software Foundation; either
//   version 2 of the License, or (at your option) any later version.
//
//   This library is distributed in the hope that it will be useful,
//   but WITHOUT ANY WARRANTY; without even the implied warranty of
//   MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU
//   Library General Public License for more details.
//
//   You should have received a copy of the GNU Library General Public
//   License along with this library; if not, write to the Free Software
//   Foundation, Inc., 59 Temple Place, Suite 330, Boston, MA  02111-1307  USA

import GLib from 'gi://GLib';

// Quote a single word for /bin/sh.
const q = s => GLib.shell_quote(String(s ?? ''));

// Leading environment assignments of a host entry, e.g.
//   TERM="xterm" LANG="C" -p 2222 user@host
const ENV_PREFIX = /^((?:\w+="(?:\\"|[^"])*"\s+)*)(.*)$/s;

/**
 * Split a host entry into its environment prefix and the remaining
 * protocol arguments. Both parts are shell fragments written by the user
 * and are intentionally not quoted.
 *
 * @param {string} host
 * @returns {[string, string]}
 */
function splitHost(host) {
    const [, env, args] = (host ?? '').match(ENV_PREFIX);
    return [env.trim(), args.trim()];
}

/**
 * The shell command that runs inside the terminal for a child entry,
 * or null if the entry is an app that does not run in a terminal.
 *
 * @param {object} child
 * @returns {string|null}
 */
function innerCommand(child) {
    if (child.Type === '__item__') {
        const [env, args] = splitHost(child.Host);
        return [env, child.Protocol, args].filter(Boolean).join(' ');
    }
    if (child.Type === '__app__' && child.Protocol === 'True')
        return child.Host;
    return null;
}

// ******************************************************
// Base class
// ******************************************************
class Terminal {
    constructor(binary) {
        this.binary = binary;
    }

    get supportsWindows() {
        return true;
    }

    get supportsTabs() {
        return false;
    }

    /**
     * Shell command (for sh -c) that opens the entry in its own window,
     * or runs the app directly.
     *
     * @param {object} child
     * @returns {string}
     */
    createCmd(child) {
        const inner = innerCommand(child);
        if (inner === null)
            return child.Host;
        return this._windowCmd(child, inner);
    }

    /**
     * Arguments that add the entry as a tab to a single terminal
     * invocation (see createTabsCmd), or null if tabs are unsupported.
     *
     * @param {object} child
     * @returns {string|null}
     */
    createTabArgs(child) {
        if (!this.supportsTabs)
            return null;
        // "Execute in a shell" is ignored when opening all as tabs:
        // apps are always opened in a tab.
        const inner = innerCommand(child) ?? child.Host;
        return this._tabArgs(child, inner);
    }

    /**
     * @param {string[]} tabArgs - results of createTabArgs
     * @returns {string}
     */
    createTabsCmd(tabArgs) {
        return [this.binary, ...tabArgs].join(' ');
    }

    // Overload these for every terminal
    _windowCmd(_child, _inner) {
        throw new Error('not implemented');
    }

    _tabArgs(_child, _inner) {
        return null;
    }

    _profile(child) {
        return child.Type === '__item__' && child.Profile ? child.Profile : null;
    }
}

// ******************************************************
// GNOME Terminal
// ******************************************************
class GnomeTerminal extends Terminal {
    get supportsTabs() {
        return true;
    }

    _windowCmd(child, inner) {
        const profile = this._profile(child);
        return [
            this.binary,
            '--window',
            profile ? `--profile=${q(profile)}` : '',
            `--title=${q(child.Name)}`,
            '--', 'sh', '-c', q(inner),
        ].filter(Boolean).join(' ');
    }

    // "--" can only be used once, so tabs use the deprecated but still
    // supported -e option, which takes a single command string.
    _tabArgs(child, inner) {
        const profile = this._profile(child);
        return [
            '--tab',
            profile ? `--profile=${q(profile)}` : '',
            `--title=${q(child.Name)}`,
            '-e', q(`sh -c ${q(inner)}`),
        ].filter(Boolean).join(' ');
    }
}

// ******************************************************
// MATE Terminal
// ******************************************************
class MateTerminal extends Terminal {
    get supportsTabs() {
        return true;
    }

    _windowCmd(child, inner) {
        const profile = this._profile(child);
        return [
            this.binary,
            profile ? `--window-with-profile=${q(profile)}` : '--window',
            `--title=${q(child.Name)}`,
            '-e', q(`sh -c ${q(inner)}`),
        ].join(' ');
    }

    _tabArgs(child, inner) {
        const profile = this._profile(child);
        return [
            profile ? `--tab-with-profile=${q(profile)}` : '--tab',
            `--title=${q(child.Name)}`,
            '-e', q(`sh -c ${q(inner)}`),
        ].join(' ');
    }
}

// ******************************************************
// XFCE Terminal
// ******************************************************
class XfceTerminal extends Terminal {
    get supportsTabs() {
        return true;
    }

    _windowCmd(child, inner) {
        return `${this.binary} --title=${q(child.Name)} -x sh -c ${q(inner)}`;
    }

    _tabArgs(child, inner) {
        return `--tab --title=${q(child.Name)} -e ${q(`sh -c ${q(inner)}`)}`;
    }
}

// ******************************************************
// Terminator
// ******************************************************
class Terminator extends Terminal {
    _windowCmd(child, inner) {
        const profile = this._profile(child);
        return [
            this.binary,
            profile ? `--profile=${q(profile)}` : '',
            `--title=${q(child.Name)}`,
            '-x', 'sh', '-c', q(inner),
        ].filter(Boolean).join(' ');
    }
}

// ******************************************************
// Guake (always opens a new tab in the drop-down terminal)
// ******************************************************
class Guake extends Terminal {
    _windowCmd(child, inner) {
        return `${this.binary} --new-tab="$HOME" --rename-current-tab=${q(child.Name)} --execute-command=${q(inner)}`;
    }
}

// ******************************************************
// tmux (new window in the running tmux server)
// ******************************************************
class TMux extends Terminal {
    _windowCmd(child, inner) {
        return `${this.binary} new-window -n ${q(child.Name)} ${q(inner)}`;
    }
}

// ******************************************************
// rxvt-unicode (urxvt, urxvt256c)
// ******************************************************
class URXVT extends Terminal {
    _windowCmd(child, inner) {
        return `${this.binary} -title ${q(child.Name)} -e sh -c ${q(inner)}`;
    }
}

// ******************************************************
// LilyTerm
// ******************************************************
class LilyTerm extends Terminal {
    _windowCmd(child, inner) {
        return `${this.binary} --title ${q(child.Name)} -s -e sh -c ${q(inner)}`;
    }
}

// ******************************************************
// Tilix (formerly Terminix)
// ******************************************************
class Tilix extends Terminal {
    _windowCmd(child, inner) {
        return `${this.binary} --title=${q(child.Name)} -e ${q(`sh -c ${q(inner)}`)}`;
    }
}

// Terminal implementations, referenced by the "type" field of terminals.json.
const TYPES = {
    GnomeTerminal,
    MateTerminal,
    XfceTerminal,
    Terminator,
    Guake,
    TMux,
    URXVT,
    LilyTerm,
    Tilix,
};
const DEFAULT_TERMINAL = 'gnome-terminal';

let supportedTerms = null;

/**
 * The supported terminals, keyed by their command, shared with connmgr.py.
 *
 * @returns {Object<string, {label: string, homepage: string, type: string}>}
 */
function loadTerminals() {
    if (!supportedTerms) {
        const path = GLib.build_filenamev([
            GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]),
            'terminals.json',
        ]);
        const [, contents] = GLib.file_get_contents(path);
        supportedTerms = JSON.parse(new TextDecoder('utf-8').decode(contents));
    }
    return supportedTerms;
}

/**
 * @param {string} [key] - terminal command from the configuration
 * @returns {Terminal}
 */
export function createTerminal(key) {
    const terms = loadTerminals();
    key ??= DEFAULT_TERMINAL;
    if (!Object.hasOwn(terms, key) || !Object.hasOwn(TYPES, terms[key].type)) {
        console.warn(`CONNMGR: Unknown terminal "${key}", using ${DEFAULT_TERMINAL}`);
        key = DEFAULT_TERMINAL;
    }
    return new TYPES[terms[key].type](key);
}
