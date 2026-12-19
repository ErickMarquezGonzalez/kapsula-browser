package dev.nerdx.kapsula.data.db

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.migration.Migration
import androidx.sqlite.db.SupportSQLiteDatabase

@Database(
    entities = [
        ContainerEntity::class, DomainRuleEntity::class, BookmarkEntity::class,
        HistoryEntity::class, DownloadEntity::class, TabEntity::class,
        FilterListEntity::class, ShieldExemptionEntity::class,
        UserScriptEntity::class, ScriptValueEntity::class,
    ],
    version = 4,
    exportSchema = true,
)
abstract class KapsulaDatabase : RoomDatabase() {
    abstract fun containers(): ContainerDao
    abstract fun rules(): DomainRuleDao
    abstract fun bookmarks(): BookmarkDao
    abstract fun history(): HistoryDao
    abstract fun downloads(): DownloadDao
    abstract fun tabs(): TabDao
    abstract fun filterLists(): FilterListDao
    abstract fun shields(): ShieldDao
    abstract fun userScripts(): UserScriptDao

    companion object {
        fun build(context: Context): KapsulaDatabase =
            Room.databaseBuilder(context, KapsulaDatabase::class.java, "kapsula.db")
                .addMigrations(MIGRATION_1_2, MIGRATION_2_3, MIGRATION_3_4)
                .build()

        val MIGRATION_3_4 = object : Migration(3, 4) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL("ALTER TABLE `containers` ADD COLUMN `userAgent` TEXT")
                db.execSQL("ALTER TABLE `containers` ADD COLUMN `language` TEXT")
                db.execSQL("ALTER TABLE `containers` ADD COLUMN `temporary` INTEGER NOT NULL DEFAULT 0")
                db.execSQL("ALTER TABLE `containers` ADD COLUMN `isolated` TEXT")
                db.execSQL("ALTER TABLE `tabs` ADD COLUMN `spaceId` TEXT")
                db.execSQL(CREATE_USER_SCRIPTS)
                db.execSQL(CREATE_SCRIPT_VALUES)
            }
        }
        const val CREATE_USER_SCRIPTS = "CREATE TABLE IF NOT EXISTS `user_scripts` (`id` TEXT NOT NULL, `name` TEXT NOT NULL, " +
            "`description` TEXT NOT NULL, `sites` TEXT NOT NULL, `exclude` TEXT NOT NULL, `runAt` TEXT NOT NULL, `mode` TEXT NOT NULL, " +
            "`allFrames` INTEGER NOT NULL, `containers` TEXT NOT NULL, `inPrivate` INTEGER NOT NULL, `enabled` INTEGER NOT NULL, " +
            "`code` TEXT NOT NULL, `createdAt` INTEGER NOT NULL, `updatedAt` INTEGER NOT NULL, `lastError` TEXT, PRIMARY KEY(`id`))"
        const val CREATE_SCRIPT_VALUES = "CREATE TABLE IF NOT EXISTS `script_values` (`scriptId` TEXT NOT NULL, " +
            "`key` TEXT NOT NULL, `value` TEXT NOT NULL, PRIMARY KEY(`scriptId`, `key`))"

        val MIGRATION_2_3 = object : Migration(2, 3) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL(
                    "CREATE TABLE IF NOT EXISTS `shield_exemptions` (`domain` TEXT NOT NULL, `createdAt` INTEGER NOT NULL, PRIMARY KEY(`domain`))"
                )
            }
        }

        val MIGRATION_1_2 = object : Migration(1, 2) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL(
                    "CREATE TABLE IF NOT EXISTS `filter_lists` (`id` TEXT NOT NULL, `name` TEXT NOT NULL, `url` TEXT NOT NULL, " +
                        "`enabled` INTEGER NOT NULL, `builtin` INTEGER NOT NULL, `homepage` TEXT, `license` TEXT, " +
                        "`lastUpdated` INTEGER NOT NULL, `lastChecked` INTEGER NOT NULL, `etag` TEXT, `lastModified` TEXT, " +
                        "`lastError` TEXT, `sortOrder` INTEGER NOT NULL, PRIMARY KEY(`id`))"
                )
            }
        }
    }
}
