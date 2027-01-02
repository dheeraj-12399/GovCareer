package com.govcareer.app.data

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import org.json.JSONArray

/**
 * Persistent local SQLite cache (offline-first job browsing + last sync metadata).
 */
class GovCareerLocalDb(context: Context) : SQLiteOpenHelper(context, "govcareer_local.db", null, 1) {

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS cached_opportunities (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                organisation TEXT NOT NULL,
                sector TEXT NOT NULL,
                category TEXT NOT NULL,
                subCategory TEXT DEFAULT '',
                noticeType TEXT DEFAULT 'new',
                locationText TEXT DEFAULT '',
                qualificationsJson TEXT DEFAULT '[]',
                summary TEXT DEFAULT '',
                sourceUrl TEXT DEFAULT '',
                applicationUrl TEXT DEFAULT '',
                applicationEndDate TEXT DEFAULT '',
                vacanciesText TEXT DEFAULT '',
                salaryText TEXT DEFAULT '',
                status TEXT DEFAULT 'published',
                isVerified INTEGER DEFAULT 0,
                syncedAt INTEGER NOT NULL
            )
            """.trimIndent()
        )
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS sync_meta (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            )
            """.trimIndent()
        )
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        // Additive migrations only — preserve local data
    }

    fun replaceCachedOpportunities(items: List<Opportunity>, syncedAtMs: Long) {
        val db = writableDatabase
        db.beginTransaction()
        try {
            db.delete("cached_opportunities", null, null)
            items.forEach { o ->
                val cv = ContentValues().apply {
                    put("id", o.id)
                    put("title", o.title)
                    put("organisation", o.organisation)
                    put("sector", o.sector)
                    put("category", o.category)
                    put("subCategory", o.subCategory)
                    put("noticeType", o.noticeType)
                    put("locationText", o.locationText)
                    put("qualificationsJson", JSONArray(o.qualifications).toString())
                    put("summary", o.summary)
                    put("sourceUrl", o.sourceUrl)
                    put("applicationUrl", o.applicationUrl)
                    put("applicationEndDate", o.applicationEndDate)
                    put("vacanciesText", o.vacanciesText)
                    put("salaryText", o.salaryText)
                    put("status", o.status)
                    put("isVerified", if (o.isVerified) 1 else 0)
                    put("syncedAt", syncedAtMs)
                }
                db.insertWithOnConflict("cached_opportunities", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
            }
            val meta = ContentValues().apply {
                put("key", "last_sync_ms")
                put("value", syncedAtMs.toString())
            }
            db.insertWithOnConflict("sync_meta", null, meta, SQLiteDatabase.CONFLICT_REPLACE)
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    fun getCachedOpportunities(): List<Opportunity> {
        val out = mutableListOf<Opportunity>()
        val db = readableDatabase
        db.rawQuery("SELECT * FROM cached_opportunities ORDER BY syncedAt DESC", null).use { c ->
            while (c.moveToNext()) {
                val qualsArr = try {
                    val a = JSONArray(c.getString(c.getColumnIndexOrThrow("qualificationsJson")))
                    (0 until a.length()).map { a.optString(it) }
                } catch (_: Exception) {
                    emptyList()
                }
                out.add(
                    Opportunity(
                        id = c.getString(c.getColumnIndexOrThrow("id")),
                        title = c.getString(c.getColumnIndexOrThrow("title")),
                        organisation = c.getString(c.getColumnIndexOrThrow("organisation")),
                        sector = c.getString(c.getColumnIndexOrThrow("sector")),
                        category = c.getString(c.getColumnIndexOrThrow("category")),
                        subCategory = c.getString(c.getColumnIndexOrThrow("subCategory")),
                        noticeType = c.getString(c.getColumnIndexOrThrow("noticeType")),
                        locationText = c.getString(c.getColumnIndexOrThrow("locationText")),
                        qualifications = qualsArr,
                        summary = c.getString(c.getColumnIndexOrThrow("summary")),
                        sourceUrl = c.getString(c.getColumnIndexOrThrow("sourceUrl")),
                        applicationUrl = c.getString(c.getColumnIndexOrThrow("applicationUrl")),
                        applicationEndDate = c.getString(c.getColumnIndexOrThrow("applicationEndDate")),
                        vacanciesText = c.getString(c.getColumnIndexOrThrow("vacanciesText")),
                        salaryText = c.getString(c.getColumnIndexOrThrow("salaryText")),
                        status = c.getString(c.getColumnIndexOrThrow("status")),
                        isVerified = c.getInt(c.getColumnIndexOrThrow("isVerified")) == 1,
                    )
                )
            }
        }
        return out
    }

    fun getLastSyncMs(): Long {
        readableDatabase.rawQuery("SELECT value FROM sync_meta WHERE key = 'last_sync_ms'", null).use { c ->
            return if (c.moveToFirst()) c.getString(0).toLongOrNull() ?: 0L else 0L
        }
    }
}
