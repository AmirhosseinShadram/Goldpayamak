package ir.goldpayamak.issuer

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper

internal data class IssuedLicense(
    val id: Long,
    val name: String,
    val request: String,
    val code: String,
    val issuedAt: Long,
)

internal class IssuerStore(context: Context) : SQLiteOpenHelper(context, "issued-licenses.db", null, 1) {
    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("""
            CREATE TABLE issued_licenses (
                id INTEGER PRIMARY KEY,
                customer_name TEXT NOT NULL,
                request_code TEXT NOT NULL,
                license_code TEXT NOT NULL,
                issued_at INTEGER NOT NULL
            )
        """.trimIndent())
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        error("Unsupported database migration: $oldVersion → $newVersion")
    }

    fun list(): List<IssuedLicense> =
        readableDatabase.rawQuery(
            "SELECT id, customer_name, request_code, license_code, issued_at FROM issued_licenses ORDER BY issued_at DESC, id DESC",
            null,
        ).use { rows ->
            buildList {
                while (rows.moveToNext()) {
                    add(IssuedLicense(rows.getLong(0), rows.getString(1), rows.getString(2), rows.getString(3), rows.getLong(4)))
                }
            }
        }

    fun record(name: String, request: String, code: String): IssuedLicense =
        insert(writableDatabase, IssuedLicense(0, name, request, code, System.currentTimeMillis()))

    fun delete(id: Long) {
        writableDatabase.delete("issued_licenses", "id = ?", arrayOf(id.toString()))
    }

    fun restore(records: List<IssuedLicense>): Int {
        val db = writableDatabase
        db.beginTransaction()
        try {
            val existing = list().mapTo(HashSet()) { it.copy(id = 0) }
            var added = 0
            for (record in records) {
                if (existing.add(record.copy(id = 0))) {
                    insert(db, record)
                    added++
                }
            }
            db.setTransactionSuccessful()
            return added
        } finally {
            db.endTransaction()
        }
    }

    private fun insert(db: SQLiteDatabase, record: IssuedLicense): IssuedLicense {
        val values = ContentValues().apply {
            put("customer_name", record.name)
            put("request_code", record.request)
            put("license_code", record.code)
            put("issued_at", record.issuedAt)
        }
        return record.copy(id = db.insertOrThrow("issued_licenses", null, values))
    }
}
