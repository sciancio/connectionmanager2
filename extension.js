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

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as Util from 'resource:///org/gnome/shell/misc/util.js';
import {Extension, gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {SearchProvider} from './search.js';
import {createTerminal} from './terminals.js';

// Delay before reloading the configuration after the file changed, so that
// a save that emits several events causes a single reload.
const RELOAD_DELAY_MS = 300;

function runShell(command) {
    Util.spawn(['sh', '-c', command]);
}

const ConnectionManager = GObject.registerClass(
class ConnectionManager extends PanelMenu.Button {
    _init(extension, onEntriesChanged) {
        super._init(0.5, 'Connection Manager', false);

        this._extension = extension;
        this._onEntriesChanged = onEntriesChanged;

        const icon = new St.Icon({
            gicon: Gio.icon_new_for_string(`${extension.path}/emblem-cm-symbolic.svg`),
            style_class: 'system-status-icon',
        });
        this.add_child(icon);

        // Folders are nested submenus. PopupMenu closes the open submenu
        // when another one opens, which would close a folder when one of
        // its subfolders is opened, so let submenus stay open.
        this.menu._setOpenedSubMenu = () => {};

        const {metadata} = extension;
        this.configFile = GLib.build_filenamev([GLib.get_home_dir(), metadata['sw_config']]);
        this._prefsBin = GLib.build_filenamev([extension.path, metadata['sw_bin']]);

        this.readConf();
    }

    readConf() {
        this.menu.removeAll();
        const entries = [];
        let searchEnabled = true;

        try {
            const [, contents] = GLib.file_get_contents(this.configFile);
            const jsondata = JSON.parse(new TextDecoder('utf-8').decode(contents));
            const settings = jsondata.Global ?? {};

            this._menuOpenTabs = !/^false$/i.test(settings.menu_open_tabs);
            this._menuOpenWindows = !/^false$/i.test(settings.menu_open_windows);
            searchEnabled = !/^true$/i.test(settings.search_disabled);
            this._terminal = createTerminal(settings.terminal ?? 0);

            this._readTree(jsondata.Root ?? [], this.menu, '', entries);
        } catch (e) {
            if (e.matches?.(GLib.FileError, GLib.FileError.NOENT))
                console.warn(`CONNMGR: Config file not found: ${this.configFile}`);
            else
                console.error(`CONNMGR: Error reading config file ${this.configFile}: ${e}`);
        }

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const prefsItem = new PopupMenu.PopupMenuItem(_('Connection Manager Settings'));
        prefsItem.connect('activate', () => {
            Util.spawn(['python3', this._prefsBin, this._extension.path]);
        });
        this.menu.addMenuItem(prefsItem);

        this._onEntriesChanged(entries, searchEnabled);
    }

    _addItem(menu, iconName, text, callback, position) {
        const item = new PopupMenu.PopupBaseMenuItem();
        item.add_child(new St.Icon({
            icon_name: iconName,
            style_class: 'popup-menu-icon connmgr-icon',
        }));
        item.add_child(new St.Label({text, y_align: Clutter.ActorAlign.CENTER}));
        item.connect('activate', callback);
        menu.addMenuItem(item, position);
        return item;
    }

    _readTree(node, menu, indent, entries) {
        const windowCmds = [];
        const tabArgs = [];

        for (const [child] of node) {
            switch (child?.Type) {
            case '__item__':
            case '__app__': {
                const command = this._terminal.createCmd(child);
                const iconName = child.Type === '__item__'
                    ? 'utilities-terminal-symbolic'
                    : 'system-run-symbolic';

                const run = () => runShell(command);
                this._addItem(menu, iconName, indent + child.Name, run);

                windowCmds.push(command);
                const tab = this._terminal.createTabArgs(child);
                if (tab)
                    tabArgs.push(tab);

                entries.push({
                    type: child.Type,
                    terminal: this._terminal.binary,
                    name: child.Name,
                    description: child.Host,
                    run,
                });
                break;
            }
            case '__sep__':
                menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
                break;
            case '__folder__': {
                const sub = new PopupMenu.PopupSubMenuMenuItem(indent + child.Name);
                menu.addMenuItem(sub);
                this._readTree(child.Children ?? [], sub.menu, `${indent}  `, entries);
                break;
            }
            }
        }

        if (windowCmds.length === 0)
            return;

        let position = 0;

        if (this._menuOpenWindows && this._terminal.supportsWindows) {
            this._addItem(menu, 'window-new-symbolic', `${indent}${_('Open all windows')}`,
                () => windowCmds.forEach(runShell), position++);
        }

        if (this._menuOpenTabs && this._terminal.supportsTabs && tabArgs.length > 0) {
            const command = this._terminal.createTabsCmd(tabArgs);
            this._addItem(menu, 'tab-new-symbolic', `${indent}${_('Open all as tabs')}`,
                () => runShell(command), position++);
        }

        if (position > 0)
            menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem(), position);
    }
});

export default class ConnectionManagerExtension extends Extension {
    enable() {
        this._searchProvider = null;

        this._button = new ConnectionManager(this,
            (entries, enabled) => this._updateSearch(entries, enabled));
        Main.panel.addToStatusArea(this.uuid, this._button);

        const file = Gio.File.new_for_path(this._button.configFile);
        this._monitor = file.monitor_file(Gio.FileMonitorFlags.NONE, null);
        this._monitorId = this._monitor.connect('changed', () => this._scheduleReload());
    }

    _updateSearch(entries, enabled) {
        if (!enabled) {
            this._removeSearch();
            return;
        }

        // GNOME Shell keeps the destroyed results display on a provider
        // after removeProvider(), so a removed provider can't be added
        // again: always register a new one.
        if (!this._searchProvider) {
            this._searchProvider = new SearchProvider(this);
            Main.overview.searchController.addProvider(this._searchProvider);
        }
        this._searchProvider.setEntries(entries);
    }

    _removeSearch() {
        if (!this._searchProvider)
            return;
        Main.overview.searchController.removeProvider(this._searchProvider);
        this._searchProvider = null;
    }

    _scheduleReload() {
        if (this._reloadId)
            GLib.source_remove(this._reloadId);
        this._reloadId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, RELOAD_DELAY_MS, () => {
            this._reloadId = 0;
            this._button.readConf();
            return GLib.SOURCE_REMOVE;
        });
    }

    disable() {
        if (this._reloadId) {
            GLib.source_remove(this._reloadId);
            this._reloadId = 0;
        }

        if (this._monitor) {
            this._monitor.disconnect(this._monitorId);
            this._monitor.cancel();
            this._monitor = null;
        }

        this._removeSearch();

        this._button?.destroy();
        this._button = null;
    }
}
