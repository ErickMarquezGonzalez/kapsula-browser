'use strict';
// Listas incluidas por defecto (con copia de respaldo en assets/filters). Mismas que la app Android.
const BUILTIN_LISTS = [
  { id: 'easylist', name: 'EasyList', url: 'https://easylist.to/easylist/easylist.txt', homepage: 'https://easylist.to', license: 'GPLv3 / CC BY-SA 3.0 — © The EasyList authors' },
  { id: 'easyprivacy', name: 'EasyPrivacy', url: 'https://easylist.to/easylist/easyprivacy.txt', homepage: 'https://easylist.to', license: 'GPLv3 / CC BY-SA 3.0 — © The EasyList authors' },
  { id: 'ublock-filters', name: 'uBlock filters', url: 'https://ublockorigin.github.io/uAssets/filters/filters.txt', homepage: 'https://github.com/uBlockOrigin/uAssets', license: 'GPLv3 — © Raymond Hill y colaboradores de uAssets' },
  { id: 'ublock-privacy', name: 'uBlock filters – Privacy', url: 'https://ublockorigin.github.io/uAssets/filters/privacy.txt', homepage: 'https://github.com/uBlockOrigin/uAssets', license: 'GPLv3 — © Raymond Hill y colaboradores de uAssets' },
  { id: 'ublock-badware', name: 'uBlock filters – Badware risks', url: 'https://ublockorigin.github.io/uAssets/filters/badware.txt', homepage: 'https://github.com/uBlockOrigin/uAssets', license: 'GPLv3 — © Raymond Hill y colaboradores de uAssets' },
  { id: 'adguard-base', name: 'AdGuard Base', url: 'https://filters.adtidy.org/extension/ublock/filters/2.txt', homepage: 'https://github.com/AdguardTeam/AdguardFilters', license: 'GPLv3 — © AdGuard Software Ltd.' },
  { id: 'peter-lowe', name: "Peter Lowe's Ad and tracking server list", url: 'https://pgl.yoyo.org/adservers/serverlist.php?hostformat=adblockplus&showintro=1&mimetype=plaintext', homepage: 'https://pgl.yoyo.org/adservers/', license: 'Uso libre según las condiciones de pgl.yoyo.org — © Peter Lowe' },
];

const ENGINE_CREDIT = 'Motor: @ghostery/adblocker — MPL 2.0 (https://github.com/ghostery/adblocker). Recursos de scriptlets de uBlock Origin (GPLv3).';

module.exports = { BUILTIN_LISTS, ENGINE_CREDIT };
