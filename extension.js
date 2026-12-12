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

import St from 'gi://St';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as Util from 'resource:///org/gnome/shell/misc/util.js';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

import { TerminalCommand } from './terminals.js';

const ConnectionManager = GObject.registerClass(
class ConnectionManager extends PanelMenu.Button {
    _init(extension) {
        super._init(1.0, 'Connection Manager', false);

        this._extension = extension;
        this._box = new St.BoxLayout();

        const iconPath = GLib.build_filenamev([this._extension.path, 'emblem-cm-symbolic.svg']);
        const gicon = GLib.file_test(iconPath, GLib.FileTest.EXISTS)
            ? Gio.icon_new_for_string(iconPath)
            : Gio.icon_new_for_string('network-server-symbolic');

        this._icon = new St.Icon({
            gicon: gicon,
            icon_size: 15,
            style_class: 'system-status-icon'
        });

        this._bin = new St.Bin({ child: this._icon });
        this._box.add_child(this._bin);
        this.add_child(this._box);

        const CMPrefs = this._extension.metadata;
        this._configFile = GLib.build_filenamev([GLib.get_home_dir(), CMPrefs['sw_config']]);
        this._prefFile = `${GLib.build_filenamev([this._extension.path, CMPrefs['sw_bin']])} ${this._extension.path}`;

        this._readConf();
    }

    _readConf() {
        this.menu.removeAll();

        if (GLib.file_test(this._configFile, GLib.FileTest.EXISTS)) {
            try {
                const [, contents] = GLib.file_get_contents(this._configFile);
                const decoder = new TextDecoder('utf-8');
                const jsondata = JSON.parse(decoder.decode(contents));
                const root = jsondata['Root'] || [];

                if (typeof jsondata.Global === 'undefined') {
                    jsondata.Global = {};
                }

                this._menu_open_tabs = !(/^false$/i.test(jsondata.Global.menu_open_tabs));
                this._menu_open_windows = !(/^false$/i.test(jsondata.Global.menu_open_windows));
                this._terminal = jsondata.Global.terminal || 0;

                this.TermCmd = new TerminalCommand(this._terminal);
                this._readTree(root, this, '');
            } catch (e) {
                console.error(`CONNMGR: Error parsing config file ${this._configFile}: ${e}`);
            }
        } else {
            console.warn(`CONNMGR: Config file not found: ${this._configFile}`);
        }

        const menuSepPref = new PopupMenu.PopupSeparatorMenuItem();
        this.menu.addMenuItem(menuSepPref);

        const menuPref = new PopupMenu.PopupMenuItem('Connection Manager Settings');
        menuPref.connect('activate', () => {
            Util.trySpawnCommandLine(`python3 ${this._prefFile}`);
        });
        this.menu.addMenuItem(menuPref);
    }

    _readTree(node, parent, ident) {
        let childHasItem = false;
        const commandAll = [];
        const commandTab = [];
        const sshparamsTab = [];
        let itemnr = 0;

        for (let i = 0; i < node.length; i++) {
            const child = node[i][0];

            if (child && Object.prototype.hasOwnProperty.call(child, 'Type')) {
                if (child.Type === '__item__' || child.Type === '__app__') {
                    const menuItem = new PopupMenu.PopupBaseMenuItem();
                    const iconName = child.Type === '__item__' ? 'utilities-terminal-symbolic' : 'system-run-symbolic';

                    const icon = new St.Icon({
                        icon_name: iconName,
                        style_class: 'connmgr-icon popup-menu-icon'
                    });
                    menuItem.add_child(icon);

                    const label = new St.Label({ text: ident + child.Name });
                    menuItem.add_child(label);

                    this.TermCmd.resetEnv();
                    this.TermCmd.setChild(child);
                    const command = this.TermCmd.createCmd();
                    this.TermCmd.resetEnv();
                    const [commandT, sshparamsT] = this.TermCmd.createTabCmd();

                    menuItem.connect('activate', () => {
                        Util.spawnCommandLine(command);
                    });
                    parent.menu.addMenuItem(menuItem);

                    childHasItem = true;
                    if (this._menu_open_windows) commandAll[itemnr] = command;
                    if (this._menu_open_tabs) {
                        commandTab[itemnr] = commandT;
                        sshparamsTab[itemnr] = sshparamsT;
                    }
                    itemnr++;
                }

                if (child.Type === '__sep__') {
                    parent.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
                }

                if (child.Type === '__folder__') {
                    const menuSub = new PopupMenu.PopupSubMenuMenuItem(ident + child.Name);
                    parent.menu.addMenuItem(menuSub);
                    this._readTree(child.Children || [], menuSub, `${ident}  `);
                }
            }
        }

        let position = 0;
        if (childHasItem) {
            if (this._menu_open_windows && this.TermCmd.supportWindows()) {
                const menuItemAll = new PopupMenu.PopupBaseMenuItem();
                const iconAll = new St.Icon({
                    icon_name: 'document-open-symbolic',
                    style_class: 'connmgr-icon popup-menu-icon'
                });
                menuItemAll.add_child(iconAll);

                const label = new St.Label({ text: `${ident}Open all windows` });
                menuItemAll.add_child(label);

                parent.menu.addMenuItem(menuItemAll, position++);
                menuItemAll.connect('activate', () => {
                    for (let c = 0; c < commandAll.length; c++) {
                        Util.spawnCommandLine(commandAll[c]);
                    }
                });
            }

            if (this._menu_open_tabs && this.TermCmd.supportTabs()) {
                const menuItemTabs = new PopupMenu.PopupBaseMenuItem();
                const iconTabs = new St.Icon({
                    icon_name: 'tab-new-symbolic',
                    style_class: 'connmgr-icon popup-menu-icon'
                });
                menuItemTabs.add_child(iconTabs);

                const label = new St.Label({ text: `${ident}Open all as tabs` });
                menuItemTabs.add_child(label);

                parent.menu.addMenuItem(menuItemTabs, position++);
                const term = this.TermCmd.get_terminal();

                menuItemTabs.connect('activate', () => {
                    let mycommand = '';
                    for (let c = 0; c < commandTab.length; c++) {
                        mycommand += `${commandTab[c]} `;
                    }
                    const fullCmd = sshparamsTab[0] + ' ' + term + ' ' + mycommand;
                    Util.spawnCommandLine('sh -c ' + JSON.stringify(fullCmd) + ' &');
                });
            }

            parent.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem(), position);
        }
    }
});

export default class ConnectionManagerExtension extends Extension {
    enable() {
        this._cm = new ConnectionManager(this);
        Main.panel.addToStatusArea(this.uuid, this._cm);

        const file = Gio.file_new_for_path(this._cm._configFile);
        this._monitor = file.monitor(Gio.FileMonitorFlags.NONE, null);
        this._monitorId = this._monitor.connect('changed', () => {
            this._cm._readConf();
        });
    }

    disable() {
        if (this._monitor) {
            if (this._monitorId) {
                this._monitor.disconnect(this._monitorId);
                this._monitorId = null;
            }
            this._monitor.cancel();
            this._monitor = null;
        }

        if (this._cm) {
            this._cm.destroy();
            this._cm = null;
        }
    }
}

