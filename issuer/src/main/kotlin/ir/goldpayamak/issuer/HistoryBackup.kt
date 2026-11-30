package ir.goldpayamak.issuer

import ir.goldpayamak.core.OfflineLicense
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec
import org.json.JSONArray
import org.json.JSONObject

internal object HistoryBackup {
    private val magic = "GP-ISSUER-1".toByteArray(Charsets.US_ASCII)
    private const val SALT_SIZE = 16
    private const val NONCE_SIZE = 12
    private const val TAG_BITS = 128
    private const val MAX_BYTES = 16 * 1024 * 1024
    const val MIN_PASSWORD_LENGTH = 12
    private val random = SecureRandom()
    private val codeFormat = Regex("(?:MN1\\.)?[A-Za-z0-9_-]{80,100}")

    fun encrypt(records: List<IssuedLicense>, password: CharArray): ByteArray {
        require(password.size >= MIN_PASSWORD_LENGTH)
        val json = JSONArray()
        for (record in records) {
            json.put(JSONObject()
                .put("name", record.name)
                .put("request", record.request)
                .put("code", record.code)
                .put("issuedAt", record.issuedAt))
        }
        val plaintext = json.toString().toByteArray(Charsets.UTF_8)
        val salt = ByteArray(SALT_SIZE).also(random::nextBytes)
        val nonce = ByteArray(NONCE_SIZE).also(random::nextBytes)
        val header = magic + salt + nonce
        try {
            require(plaintext.size <= MAX_BYTES - header.size - TAG_BITS / 8)
            return header + cipher(Cipher.ENCRYPT_MODE, password, salt, nonce, header).doFinal(plaintext)
        } finally {
            plaintext.fill(0)
        }
    }

    fun decrypt(input: InputStream, password: CharArray): List<IssuedLicense> {
        val stored = readBounded(input)
        val saltStart = magic.size
        val nonceStart = saltStart + SALT_SIZE
        val bodyStart = nonceStart + NONCE_SIZE
        require(stored.size >= bodyStart + TAG_BITS / 8 && stored.copyOfRange(0, saltStart).contentEquals(magic))
        val salt = stored.copyOfRange(saltStart, nonceStart)
        val nonce = stored.copyOfRange(nonceStart, bodyStart)
        val header = stored.copyOfRange(0, bodyStart)
        val plaintext = cipher(Cipher.DECRYPT_MODE, password, salt, nonce, header)
            .doFinal(stored, bodyStart, stored.size - bodyStart)
        try {
            val json = JSONArray(plaintext.toString(Charsets.UTF_8))
            return List(json.length()) { index ->
                val row = json.getJSONObject(index)
                val name = row.getString("name")
                val request = row.getString("request")
                val code = row.getString("code")
                val date = row.getLong("issuedAt")
                require(name.isNotBlank() && name.length <= 100 &&
                    OfflineLicense.isRequestCode(request) && codeFormat.matches(code) && date > 0)
                IssuedLicense(0, name, request, code, date)
            }
        } finally {
            plaintext.fill(0)
        }
    }

    private fun cipher(mode: Int, password: CharArray, salt: ByteArray, nonce: ByteArray, header: ByteArray): Cipher {
        val spec = PBEKeySpec(password, salt, 600_000, 256)
        try {
            val bytes = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded
            try {
                return Cipher.getInstance("AES/GCM/NoPadding").apply {
                    init(mode, SecretKeySpec(bytes, "AES"), GCMParameterSpec(TAG_BITS, nonce))
                    updateAAD(header)
                }
            } finally {
                bytes.fill(0)
            }
        } finally {
            spec.clearPassword()
        }
    }

    private fun readBounded(input: InputStream): ByteArray {
        val output = ByteArrayOutputStream()
        val buffer = ByteArray(8192)
        while (true) {
            val count = input.read(buffer)
            if (count < 0) return output.toByteArray()
            require(output.size() <= MAX_BYTES - count)
            output.write(buffer, 0, count)
        }
    }
}
