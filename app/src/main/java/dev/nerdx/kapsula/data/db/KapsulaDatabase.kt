package dev.nerdx.kapsula.data.db

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase

@Database(
    entities = [
        ContainerEntity::class, DomainRuleEntity::class, BookmarkEntity::class,
        HistoryEntity::class, DownloadEntity::class, TabEntity::class,
    ],
    version = 1,
    exportSchema = true,
)
abstract class KapsulaDatabase : RoomDatabase() {
    abstract fun containers(): ContainerDao
    abstract fun rules(): DomainRuleDao
    abstract fun bookmarks(): BookmarkDao
    abstract fun history(): HistoryDao
    abstract fun downloads(): DownloadDao
    abstract fun tabs(): TabDao

    companion object {
        fun build(context: Context): KapsulaDatabase =
            Room.databaseBuilder(context, KapsulaDatabase::class.java, "kapsula.db").build()
    }
}
