package dev.nerdx.kapsula.adblock

/** Listas incluidas por defecto (con copia de respaldo en assets/filters). */
data class BuiltinList(
    val id: String,
    val name: String,
    val url: String,
    val homepage: String,
    val license: String,
)

object FilterListCatalog {
    val builtins = listOf(
        BuiltinList(
            "easylist", "EasyList", "https://easylist.to/easylist/easylist.txt",
            "https://easylist.to", "GPLv3 / CC BY-SA 3.0 — © The EasyList authors",
        ),
        BuiltinList(
            "easyprivacy", "EasyPrivacy", "https://easylist.to/easylist/easyprivacy.txt",
            "https://easylist.to", "GPLv3 / CC BY-SA 3.0 — © The EasyList authors",
        ),
        BuiltinList(
            "ublock-filters", "uBlock filters", "https://ublockorigin.github.io/uAssets/filters/filters.txt",
            "https://github.com/uBlockOrigin/uAssets", "GPLv3 — © Raymond Hill y colaboradores de uAssets",
        ),
        BuiltinList(
            "ublock-privacy", "uBlock filters – Privacy", "https://ublockorigin.github.io/uAssets/filters/privacy.txt",
            "https://github.com/uBlockOrigin/uAssets", "GPLv3 — © Raymond Hill y colaboradores de uAssets",
        ),
        BuiltinList(
            "ublock-badware", "uBlock filters – Badware risks", "https://ublockorigin.github.io/uAssets/filters/badware.txt",
            "https://github.com/uBlockOrigin/uAssets", "GPLv3 — © Raymond Hill y colaboradores de uAssets",
        ),
        BuiltinList(
            "adguard-base", "AdGuard Base", "https://filters.adtidy.org/extension/ublock/filters/2.txt",
            "https://github.com/AdguardTeam/AdguardFilters", "GPLv3 — © AdGuard Software Ltd.",
        ),
        BuiltinList(
            "peter-lowe", "Peter Lowe's Ad and tracking server list",
            "https://pgl.yoyo.org/adservers/serverlist.php?hostformat=adblockplus&showintro=1&mimetype=plaintext",
            "https://pgl.yoyo.org/adservers/", "Uso libre según las condiciones de pgl.yoyo.org — © Peter Lowe",
        ),
    )

    fun assetPath(id: String) = "filters/$id.txt"

    const val ENGINE_CREDIT = "Motor: adblock-rust de Brave Software — MPL 2.0 (https://github.com/brave/adblock-rust)"
}
