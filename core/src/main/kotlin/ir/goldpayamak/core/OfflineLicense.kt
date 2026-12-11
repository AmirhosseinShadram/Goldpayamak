package ir.goldpayamak.core

import java.security.GeneralSecurityException
import java.security.KeyFactory
import java.security.MessageDigest
import java.security.PrivateKey
import java.security.Signature
import java.security.spec.X509EncodedKeySpec
import java.util.Base64

enum class LicenseType(val codePrefix: String, internal val domain: String) {
    APP("", "goldpayamak-license-v1"),
    MULTIPLE_NAMES("MN1.", "goldpayamak-multiple-names-v1"),
    PRO("PRO1.", "goldpayamak-pro-v1"),
}

object OfflineLicense {
    private val urlEncoder = Base64.getUrlEncoder().withoutPadding()
    private val requestFormat = Regex("[A-Za-z0-9_-]{22}")
    private val signatureFormat = Regex("[A-Za-z0-9_-]{80,100}")

    fun requestCode(packageName: String, androidId: String): String {
        val identity = "$packageName:$androidId".toByteArray(Charsets.UTF_8)
        val digest = MessageDigest.getInstance("SHA-256").digest(identity)
        return urlEncoder.encodeToString(digest.copyOf(16))
    }

    fun sign(privateKey: PrivateKey, requestCode: String, type: LicenseType = LicenseType.APP): String {
        require(requestFormat.matches(requestCode))
        val signer = Signature.getInstance("SHA256withECDSA")
        signer.initSign(privateKey)
        signer.update(payload(type, requestCode))
        return type.codePrefix + urlEncoder.encodeToString(signer.sign())
    }

    fun fullVersionType(publicKey: String, requestCode: String, license: String): LicenseType? {
        val type = if (license.trim().startsWith(LicenseType.PRO.codePrefix)) LicenseType.PRO else LicenseType.APP
        return type.takeIf { verify(publicKey, requestCode, license, it) }
    }

    fun isRequestCode(value: String): Boolean = requestFormat.matches(value)

    private fun payload(type: LicenseType, requestCode: String) =
        "${type.domain}:$requestCode".toByteArray(Charsets.UTF_8)

    fun verify(publicKey: String, requestCode: String, license: String, type: LicenseType = LicenseType.APP): Boolean {
        val trimmed = license.trim()
        if (!trimmed.startsWith(type.codePrefix)) return false
        val code = trimmed.removePrefix(type.codePrefix)
        if (!requestFormat.matches(requestCode) || !signatureFormat.matches(code)) return false

        return try {
            val keyBytes = Base64.getDecoder().decode(publicKey)
            val key = KeyFactory.getInstance("EC").generatePublic(X509EncodedKeySpec(keyBytes))
            val verifier = Signature.getInstance("SHA256withECDSA")
            verifier.initVerify(key)
            verifier.update(payload(type, requestCode))
            verifier.verify(Base64.getUrlDecoder().decode(code))
        } catch (_: GeneralSecurityException) {
            false
        } catch (_: IllegalArgumentException) {
            false
        }
    }
}
