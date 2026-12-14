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
    ],
    version = 3,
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

    companion object {
        fun build(context: Context): KapsulaDatabase =
            Room.databaseBuilder(context, KapsulaDatabase::class.java, "kapsula.db")
                .addMigrations(MIGRATION_1_2, MIGRATION_2_3)
                .build()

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
