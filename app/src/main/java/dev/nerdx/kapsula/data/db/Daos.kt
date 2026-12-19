package dev.nerdx.kapsula.data.db

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import androidx.room.Transaction
import androidx.room.Update
import androidx.room.Upsert
import kotlinx.coroutines.flow.Flow

@Dao
interface ContainerDao {
    @Query("SELECT * FROM containers ORDER BY sortOrder, createdAt")
    fun observeAll(): Flow<List<ContainerEntity>>

    @Query("SELECT * FROM containers ORDER BY sortOrder, createdAt")
    suspend fun getAll(): List<ContainerEntity>

    @Query("SELECT * FROM containers WHERE id = :id")
    suspend fun get(id: String): ContainerEntity?

    @Insert(onConflict = OnConflictStrategy.ABORT)
    suspend fun insert(container: ContainerEntity)

    @Update
    suspend fun update(container: ContainerEntity)

    @Query("DELETE FROM containers WHERE id = :id")
    suspend fun delete(id: String)

    @Query("SELECT COALESCE(MAX(sortOrder), -1) + 1 FROM containers")
    suspend fun nextSortOrder(): Int
}

@Dao
interface DomainRuleDao {
    @Query("SELECT * FROM domain_rules ORDER BY domain")
    fun observeAll(): Flow<List<DomainRuleEntity>>

    @Query("SELECT * FROM domain_rules")
    suspend fun getAll(): List<DomainRuleEntity>

    @Query("SELECT * FROM domain_rules WHERE domain = :domain")
    suspend fun getByDomain(domain: String): DomainRuleEntity?

    @Upsert
    suspend fun upsert(rule: DomainRuleEntity)

    @Query("DELETE FROM domain_rules WHERE id = :id")
    suspend fun delete(id: Long)

    @Query("DELETE FROM domain_rules WHERE domain = :domain")
    suspend fun deleteByDomain(domain: String)

    @Query("DELETE FROM domain_rules WHERE containerId = :containerId")
    suspend fun deleteByContainer(containerId: String)
}

@Dao
interface BookmarkDao {
    @Query("SELECT * FROM bookmarks ORDER BY createdAt DESC")
    fun observeAll(): Flow<List<BookmarkEntity>>

    @Query("SELECT * FROM bookmarks WHERE url = :url LIMIT 1")
    suspend fun getByUrl(url: String): BookmarkEntity?

    @Query("SELECT EXISTS(SELECT 1 FROM bookmarks WHERE url = :url)")
    fun observeIsBookmarked(url: String): Flow<Boolean>

    @Query("SELECT * FROM bookmarks WHERE url LIKE '%' || :q || '%' OR title LIKE '%' || :q || '%' ORDER BY createdAt DESC LIMIT :limit")
    suspend fun search(q: String, limit: Int): List<BookmarkEntity>

    @Insert(onConflict = OnConflictStrategy.IGNORE)
    suspend fun insert(bookmark: BookmarkEntity): Long

    @Update
    suspend fun update(bookmark: BookmarkEntity)

    @Query("DELETE FROM bookmarks WHERE id = :id")
    suspend fun delete(id: Long)

    @Query("DELETE FROM bookmarks WHERE url = :url")
    suspend fun deleteByUrl(url: String)
}

@Dao
interface HistoryDao {
    @Query("SELECT * FROM history ORDER BY visitedAt DESC LIMIT :limit")
    fun observeRecent(limit: Int): Flow<List<HistoryEntity>>

    @Query("SELECT * FROM history WHERE url LIKE '%' || :q || '%' OR title LIKE '%' || :q || '%' ORDER BY visitedAt DESC LIMIT :limit")
    suspend fun search(q: String, limit: Int): List<HistoryEntity>

    @Query("SELECT * FROM history ORDER BY visitedAt DESC LIMIT 1")
    suspend fun latest(): HistoryEntity?

    @Insert
    suspend fun insert(entry: HistoryEntity): Long

    @Update
    suspend fun update(entry: HistoryEntity)

    @Query("UPDATE history SET title = :title WHERE id = (SELECT id FROM history WHERE url = :url ORDER BY visitedAt DESC LIMIT 1)")
    suspend fun updateLatestTitle(url: String, title: String)

    @Query("DELETE FROM history WHERE id = :id")
    suspend fun delete(id: Long)

    @Query("DELETE FROM history")
    suspend fun clear()

    @Query("DELETE FROM history WHERE containerId IS :containerId")
    suspend fun clearContainer(containerId: String?)

    @Query("SELECT * FROM history WHERE containerId IS :containerId")
    suspend fun byContainer(containerId: String?): List<HistoryEntity>

    @Query("DELETE FROM history WHERE id IN (:ids)")
    suspend fun deleteIds(ids: List<Long>)
}

@Dao
interface DownloadDao {
    @Query("SELECT * FROM downloads ORDER BY createdAt DESC")
    fun observeAll(): Flow<List<DownloadEntity>>

    @Insert
    suspend fun insert(download: DownloadEntity): Long

    @Query("DELETE FROM downloads WHERE id = :id")
    suspend fun delete(id: Long)

    @Query("DELETE FROM downloads")
    suspend fun clear()
}

@Dao
interface TabDao {
    @Query("SELECT * FROM tabs ORDER BY position")
    suspend fun getAll(): List<TabEntity>

    @Query("DELETE FROM tabs")
    suspend fun clear()

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertAll(tabs: List<TabEntity>)

    @Transaction
    suspend fun replaceAll(tabs: List<TabEntity>) {
        clear()
        insertAll(tabs)
    }
}

@Dao
interface FilterListDao {
    @Query("SELECT * FROM filter_lists ORDER BY builtin DESC, sortOrder, name")
    fun observeAll(): Flow<List<FilterListEntity>>

    @Query("SELECT * FROM filter_lists ORDER BY builtin DESC, sortOrder, name")
    suspend fun getAll(): List<FilterListEntity>

    @Query("SELECT * FROM filter_lists WHERE id = :id")
    suspend fun get(id: String): FilterListEntity?

    @Insert(onConflict = OnConflictStrategy.IGNORE)
    suspend fun insertIfMissing(list: FilterListEntity)

    @Upsert
    suspend fun upsert(list: FilterListEntity)

    @Query("UPDATE filter_lists SET enabled = :enabled WHERE id = :id")
    suspend fun setEnabled(id: String, enabled: Boolean)

    @Query("DELETE FROM filter_lists WHERE id = :id AND builtin = 0")
    suspend fun deleteCustom(id: String)
}

@Dao
interface ShieldDao {
    @Query("SELECT * FROM shield_exemptions ORDER BY domain")
    fun observeAll(): Flow<List<ShieldExemptionEntity>>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insert(entity: ShieldExemptionEntity)

    @Query("DELETE FROM shield_exemptions WHERE domain = :domain")
    suspend fun delete(domain: String)
}

@Dao
interface UserScriptDao {
    @Query("SELECT * FROM user_scripts ORDER BY createdAt")
    fun observeAll(): Flow<List<UserScriptEntity>>

    @Query("SELECT * FROM user_scripts ORDER BY createdAt")
    suspend fun getAll(): List<UserScriptEntity>

    @Query("SELECT * FROM user_scripts WHERE id = :id")
    suspend fun get(id: String): UserScriptEntity?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(script: UserScriptEntity)

    @Query("DELETE FROM user_scripts WHERE id = :id")
    suspend fun delete(id: String)

    @Query("UPDATE user_scripts SET enabled = :enabled, updatedAt = :now WHERE id = :id")
    suspend fun setEnabled(id: String, enabled: Boolean, now: Long = System.currentTimeMillis())

    @Query("UPDATE user_scripts SET lastError = :error WHERE id = :id")
    suspend fun setError(id: String, error: String?)

    @Query("SELECT * FROM script_values")
    suspend fun allValues(): List<ScriptValueEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun putValue(value: ScriptValueEntity)

    @Query("DELETE FROM script_values WHERE scriptId = :scriptId AND `key` = :key")
    suspend fun removeValue(scriptId: String, key: String)

    @Query("DELETE FROM script_values WHERE scriptId = :scriptId")
    suspend fun clearValues(scriptId: String)
}
