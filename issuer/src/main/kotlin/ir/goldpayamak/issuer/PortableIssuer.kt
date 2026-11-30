package ir.goldpayamak.issuer

import android.content.Context
import android.net.Uri
import android.util.AtomicFile
import ir.goldpayamak.core.OfflineLicense
import org.bouncycastle.asn1.sec.SECObjectIdentifiers
import org.bouncycastle.crypto.params.ECNamedDomainParameters
import org.bouncycastle.crypto.params.ECPrivateKeyParameters
import org.bouncycastle.crypto.util.PrivateKeyFactory
import org.bouncycastle.jce.provider.BouncyCastleProvider
import org.bouncycastle.openssl.PEMParser
import org.bouncycastle.openssl.jcajce.JceOpenSSLPKCS8DecryptorProviderBuilder
import org.bouncycastle.pkcs.PKCS8EncryptedPrivateKeyInfo
import java.io.File
import java.security.KeyFactory
import java.security.PrivateKey
import java.security.spec.PKCS8EncodedKeySpec
import java.security.spec.X509EncodedKeySpec
import java.util.Base64

internal class KeyFileError(message: String) : Exception(message)

private const val GOLDPAYAMAK_PUBLIC_KEY = "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEBk3WLEEmSAkZQD0vWbeq9Ls+aOzGVO7+OFjC0jPf435t+zG5/8Gh4kWh0IckJBh14+Mgemrjb+EEYymgxHa70A=="

internal class PortableIssuer(private val context: Context) {
    private val file = AtomicFile(File(context.noBackupFilesDir, "issuer-private.pem"))
    val hasKey: Boolean get() = file.baseFile.isFile

    fun unlock(password: CharArray): PrivateKey =
        file.openRead().use { PortableIssuerKey.unlock(it.readBytes(), password) }

    fun import(uri: Uri, password: CharArray): PrivateKey {
        val pem = requireNotNull(context.contentResolver.openInputStream(uri)).use { input ->
            val bytes = ByteArray(8_193)
            var size = 0
            while (size < bytes.size) {
                val count = input.read(bytes, size, bytes.size - size)
                if (count < 0) break
                size += count
            }
            require(size in 1..8_192)
            bytes.copyOf(size)
        }
        val key = PortableIssuerKey.unlock(pem, password)
        val stream = file.startWrite()
        try {
            stream.write(pem)
            file.finishWrite(stream)
        } catch (e: Exception) {
            file.failWrite(stream)
            throw e
        }
        return key
    }
}

internal object PortableIssuerKey {
    fun unlock(pem: ByteArray, password: CharArray): PrivateKey {
        val text = pem.toString(Charsets.US_ASCII).trim()
        if (text.startsWith("-----BEGIN PUBLIC KEY-----") || isPublicKey(text)) {
            throw KeyFileError("این فایل کلید عمومی است. فایل کلید خصوصی رمزدار را انتخاب کنید.")
        }
        val encrypted = try {
            PEMParser(text.reader()).use { parser ->
                val first = parser.readObject()
                require(first is PKCS8EncryptedPrivateKeyInfo && parser.readObject() == null)
                first
            }
        } catch (_: Exception) {
            throw KeyFileError("فایل کلید خصوصی رمزدار (.pem) معتبر نیست.")
        }
        val decryptor = JceOpenSSLPKCS8DecryptorProviderBuilder()
            .setProvider(BouncyCastleProvider())
            .build(password)
        val info = try {
            encrypted.decryptPrivateKeyInfo(decryptor)
        } catch (_: Exception) {
            throw KeyFileError("کلید باز نشد. رمز و سالم بودن فایل را بررسی کنید.")
        }
        val parameters = PrivateKeyFactory.createKey(info) as? ECPrivateKeyParameters
            ?: error("Expected EC signing key")
        val domain = parameters.parameters as? ECNamedDomainParameters
        require(domain?.name == SECObjectIdentifiers.secp256r1)
        val keyBytes = info.encoded
        val key = try {
            KeyFactory.getInstance("EC").generatePrivate(PKCS8EncodedKeySpec(keyBytes))
        } finally {
            keyBytes.fill(0)
        }
        val challenge = OfflineLicense.requestCode("ir.goldpayamak.issuer", "key-check")
        val signature = OfflineLicense.sign(key, challenge)
        if (!OfflineLicense.verify(GOLDPAYAMAK_PUBLIC_KEY, challenge, signature)) {
            throw KeyFileError("این کلید با نسخهٔ فعلی گلدپیامک سازگار نیست. فایل رمزدار قبلی را انتخاب کنید.")
        }
        return key
    }

    private fun isPublicKey(text: String): Boolean = runCatching {
        val bytes = Base64.getDecoder().decode(text)
        KeyFactory.getInstance("EC").generatePublic(X509EncodedKeySpec(bytes))
    }.isSuccess
}
