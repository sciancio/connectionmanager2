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

import Gio from 'gi://Gio';
import Shell from 'gi://Shell';
import St from 'gi://St';

/**
 * Overview search provider for SSH connections and custom apps.
 *
 * Entries are objects { type, terminal, name, description, run } supplied
 * through setEntries(); result ids are the entries' indexes as strings.
 * Name and description (the host) are both searched; all terms must match.
 */
export class SearchProvider {
    constructor(extension) {
        this._extension = extension;
        this._entries = [];
        this._fallbackIcon = Gio.icon_new_for_string(
            `${extension.path}/emblem-cm-symbolic.svg`);
    }

    get appInfo() {
        return null;
    }

    get canLaunchSearch() {
        return false;
    }

    get id() {
        return this._extension.uuid;
    }

    setEntries(entries) {
        this._entries = entries;
    }

    _match(ids, terms) {
        const needles = terms.map(t => t.toLowerCase());
        return ids.filter(id => {
            const entry = this._entries[id];
            if (!entry)
                return false;
            const haystack = `${entry.name} ${entry.description}`.toLowerCase();
            return needles.every(n => haystack.includes(n));
        });
    }

    getInitialResultSet(terms, _cancellable) {
        const ids = this._entries.map((_e, i) => String(i));
        return Promise.resolve(this._match(ids, terms));
    }

    getSubsearchResultSet(previousResults, terms, _cancellable) {
        return Promise.resolve(this._match(previousResults, terms));
    }

    filterResults(results, maxResults) {
        return results.slice(0, maxResults);
    }

    _appFor(entry) {
        if (entry.type !== '__item__')
            return null;
        const appSys = Shell.AppSystem.get_default();
        const app = appSys.lookup_app(`${entry.terminal}.desktop`);
        if (app)
            return app;
        // e.g. gnome-terminal -> org.gnome.Terminal.desktop
        const [[id] = []] = Shell.AppSystem.search(entry.terminal);
        return id ? appSys.lookup_app(id) : null;
    }

    getResultMetas(results, _cancellable) {
        const metas = results
            .filter(id => this._entries[id])
            .map(id => {
                const entry = this._entries[id];
                const app = this._appFor(entry);
                return {
                    id,
                    name: entry.name,
                    description: entry.description,
                    createIcon: size => app
                        ? app.create_icon_texture(size)
                        : new St.Icon({gicon: this._fallbackIcon, icon_size: size}),
                };
            });
        return Promise.resolve(metas);
    }

    createResultObject(_meta) {
        return null;
    }

    activateResult(id, _terms) {
        this._entries[id]?.run();
    }

    launchSearch(_terms) {
    }
}
