package ir.goldpayamak.app

import android.app.Application
import android.net.Uri
import android.provider.Settings
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import ir.goldpayamak.app.data.*
import ir.goldpayamak.app.sms.SendService
import ir.goldpayamak.core.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class AppViewModel(private val app: Application) : AndroidViewModel(app) {
    val prefs = Prefs(app)
    val repo = Repo(app)
    val dao get() = repo.dao

    val offlineRequestCode = if (BuildConfig.OFFLINE_LICENSE) {
        Settings.Secure.getString(app.contentResolver, Settings.Secure.ANDROID_ID)
            ?.takeIf { it.isNotBlank() }
            ?.let { OfflineLicense.requestCode(app.packageName, it) }
    } else null
    var isActivated by mutableStateOf(
        if (BuildConfig.OFFLINE_LICENSE) fullVersionType(prefs.offlineLicense) != null else prefs.isActivated
    )
        private set
    var displayName by mutableStateOf(prefs.displayName)
    var senderNames by mutableStateOf(prefs.senderNames)
        private set
    var canUseMultipleSenderNames by mutableStateOf(
        !BuildConfig.OFFLINE_LICENSE || (isActivated && (
            fullVersionType(prefs.offlineLicense) == LicenseType.PRO ||
                isValidOfflineLicense(prefs.multipleNamesLicense, LicenseType.MULTIPLE_NAMES)
            ))
    )
        private set

    val defaultSenderName: String
        get() = if (canUseMultipleSenderNames) senderNames.firstOrNull() ?: displayName else displayName

    var showActivation by mutableStateOf(false)

    fun startOfflineDemo(name: String) {
        if (displayName.isNotBlank() || name.isBlank()) return
        prefs.saveDemoName(name)
        displayName = prefs.displayName
        senderNames = prefs.senderNames
    }

    val contacts = dao.contacts().stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())
    val goldMessages = dao.goldMessages().stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())
    val selfMessages = dao.selfMessages().stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())
    val roots = dao.roots().stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())
    val actions = dao.actions().stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())
    val requests = dao.requests().stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())

    /** پیام خطای قابل‌نمایش به کاربر */
    var errorMsg by mutableStateOf<String?>(null)

    private fun guarded(block: suspend () -> Unit) = viewModelScope.launch {
        try { block() } catch (e: Exception) {
            errorMsg = e.message?.takeIf { it.any { c -> c in '\u0600'..'\u06FF' } } ?: "خطا در انجام عملیات. دوباره تلاش کنید."
        }
    }

    init {
        // پیام‌هایی که اجرای قبلی نیمه‌کاره رها کرده بود (برنامه بسته شده) شکست‌خورده حساب می‌شوند تا قابل ارسال مجدد باشند.
        viewModelScope.launch(Dispatchers.IO) {
            if (SendService.active.get() == 0) dao.failStale(System.currentTimeMillis() - 60_000L)
        }
    }

    var activating by mutableStateOf(false)

    /** فقط در نسخهٔ دمو: بدون کد فعال‌سازی */
    fun activateDemo(name: String) {
        check(BuildConfig.DEMO)
        prefs.markActivated(name)
        displayName = prefs.displayName
        senderNames = prefs.senderNames
        isActivated = true
    }

    /** اعتبارسنجی کد روی سرور؛ در صورت موفقیت نام ذخیره و برنامه برای همیشه (تا حذف برنامه) فعال می‌شود. */
    fun activate(name: String, code: String, onResult: (ActivationResult) -> Unit) {
        check(!BuildConfig.OFFLINE_LICENSE)
        activating = true
        viewModelScope.launch {
            val r = Activation.activate(app, code)
            if (r is ActivationResult.Ok) {
                prefs.markActivated(name)
                displayName = prefs.displayName
                senderNames = prefs.senderNames
                isActivated = true
            }
            activating = false
            onResult(r)
        }
    }

    private fun isValidOfflineLicense(license: String, type: LicenseType = LicenseType.APP): Boolean =
        offlineRequestCode?.let { OfflineLicense.verify(BuildConfig.LICENSE_PUBLIC_KEY, it, license, type) } == true

    private fun fullVersionType(license: String): LicenseType? =
        offlineRequestCode?.let { OfflineLicense.fullVersionType(BuildConfig.LICENSE_PUBLIC_KEY, it, license) }

    fun activateMultipleSenderNames(license: String): Boolean {
        if (isActivated && fullVersionType(license) == LicenseType.PRO) return activateOffline(displayName, license)
        if (!isActivated || !isValidOfflineLicense(license, LicenseType.MULTIPLE_NAMES)) return false
        prefs.multipleNamesLicense = license
        canUseMultipleSenderNames = true
        return true
    }

    private suspend fun checkSenderName(name: String, parentId: Long? = null) {
        if (canUseMultipleSenderNames) return
        val allowedName = if (parentId == null) displayName else repo.dao.requestOnce(parentId)?.userName
        check(name == allowedName) { "برای اضافه کردن نام‌های دیگر باید کد لایسنس رو از پشتیبانی دریافت کنید." }
    }

    fun activateOffline(name: String, license: String): Boolean {
        if (!BuildConfig.OFFLINE_LICENSE || name.isBlank()) return false
        val type = fullVersionType(license) ?: return false
        prefs.saveOfflineLicense(name, license)
        canUseMultipleSenderNames = type == LicenseType.PRO ||
            isValidOfflineLicense(prefs.multipleNamesLicense, LicenseType.MULTIPLE_NAMES)
        showActivation = false
        displayName = prefs.displayName
        senderNames = prefs.senderNames
        isActivated = true
        return true
    }

    private fun requireActivationForSending() {
        check(isActivated) { "برای ثبت و ارسال پیامک، نسخهٔ کامل را فعال کنید." }
    }

    // ---- درخواست‌ها ----
    private suspend fun dispatch(requestId: Long) {
        try {
            if (BuildConfig.CONFIRMATION_PREVIEW) dao.simulateDelivery(requestId, System.currentTimeMillis())
            else SendService.start(app, requestId)
        } catch (e: Exception) {
            dao.failQueuedMessages(requestId)
            throw e
        }
    }

    fun createConfirmationSample(onDone: (Long) -> Unit) = guarded {
        check(BuildConfig.CONFIRMATION_PREVIEW)
        onDone(repo.createConfirmationSample(displayName))
    }

    fun sendNew(ring: List<Party>, amount: TransferAmount, note: String, onDone: (Long) -> Unit) = guarded {
        requireActivationForSending()
        checkSenderName(ring[Ring.USER_INDEX].name)
        val id = repo.createOriginal(ring[Ring.USER_INDEX].name, ring, amount, note)
        dispatch(id)
        rememberSender(ring[Ring.USER_INDEX].name)
        onDone(id)
    }

    fun sendCorrection(parentId: Long, ring: List<Party>, amount: TransferAmount, note: String, onDone: (Long) -> Unit) = guarded {
        requireActivationForSending()
        checkSenderName(ring[Ring.USER_INDEX].name, parentId)
        val id = repo.createCorrection(parentId, ring[Ring.USER_INDEX].name, ring, amount, note)
        dispatch(id)
        rememberSender(ring[Ring.USER_INDEX].name)
        onDone(id)
    }

    fun sendGold(senderName: String, d: GoldData, note: String, onDone: (Long) -> Unit) = guarded {
        requireActivationForSending()
        checkSenderName(senderName)
        val id = repo.createGold(senderName, d, note)
        dispatch(id)
        rememberSender(senderName)
        onDone(id)
    }

    fun sendGoldCorrection(parentId: Long, senderName: String, d: GoldData, note: String, onDone: (Long) -> Unit) = guarded {
        requireActivationForSending()
        checkSenderName(senderName, parentId)
        val id = repo.createGoldCorrection(parentId, senderName, d, note)
        dispatch(id)
        rememberSender(senderName)
        onDone(id)
    }

    suspend fun goldOf(id: Long) = repo.goldOf(id)

    private fun rememberSender(name: String) {
        if (!canUseMultipleSenderNames) return
        prefs.rememberSender(name)
        senderNames = prefs.senderNames
    }

    fun removeSender(name: String) {
        if (!canUseMultipleSenderNames) return
        prefs.removeSender(name)
        senderNames = prefs.senderNames
    }

    /** حذف همهٔ مخاطبین، درخواست‌ها و پیام‌ها (فعال‌سازی و نام باقی می‌ماند) */
    fun clearAll(onDone: () -> Unit) = guarded {
        withContext(Dispatchers.IO) { AppDb.get(app).clearAllTables() }
        onDone()
    }

    fun cancel(parentId: Long, note: String, onDone: (Long) -> Unit) = guarded {
        requireActivationForSending()
        val id = repo.createCancel(parentId, note)
        dispatch(id)
        onDone(id)
    }

    fun retry(requestId: Long) = guarded {
        requireActivationForSending()
        repo.queueRetry(requestId)
        dispatch(requestId)
    }

    suspend fun ringOf(id: Long) = repo.ringOf(id)
    suspend fun requestOnce(id: Long) = dao.requestOnce(id)

    // ---- مخاطبین ----
    fun saveContact(c: ContactEntity?, name: String, phone: String) = guarded {
        val contact = ContactEntity(id = c?.id ?: 0, name = name.trim(), phone = phone)
        val saved = if (c == null) dao.insertContactIgnore(contact) != -1L else dao.updateContact(contact) == 1
        check(saved) { "مخاطب ذخیره نشد. نام و شماره را بررسی کنید؛ ممکن است همین مخاطب قبلاً ذخیره شده باشد." }
    }

    fun deleteContact(c: ContactEntity) = guarded { dao.deleteContact(c) }

    // ---- گزارش ----
    fun exportPdf(uri: Uri, from: Long, to: Long, fromText: String, toText: String, type: String, onDone: (Boolean) -> Unit) = viewModelScope.launch {
        val ok = withContext(Dispatchers.IO) {
            try {
                val groups = groupReport(dao.requestsBetweenOnce(from, to), dao.messagesBetweenOnce(from, to)).filter { it.request.type == type }
                app.contentResolver.openOutputStream(uri, "wt")!!.use {
                    ir.goldpayamak.app.ui.PdfReport.write(it, fromText, toText, groups, if (type == "GOLD") "گزارش طلایی" else "گزارش حواله")
                }
                true
            } catch (e: Exception) { false }
        }
        onDone(ok)
    }
}

fun kindLabel(k: String) = when (k) {
    "ORIGINAL" -> "اصلی"
    "CORRECTION" -> "اصلاحیه"
    "CANCEL" -> "کنسلی"
    else -> k
}

fun statusLabel(s: String) = when (s) {
    Status.PENDING -> "در صف ارسال"
    Status.SENDING -> "در حال ارسال"
    Status.SENT -> "ارسال شد"
    Status.DELIVERED -> "تحویل شد"
    Status.FAILED -> "ناموفق"
    Status.SELF -> "ثبت (طرف ۲، ارسال نمی‌شود)"
    Status.REQ_ACTIVE -> "فعال"
    Status.REQ_SUPERSEDED -> "اصلاح شده"
    Status.REQ_CANCELLED -> "کنسل شده"
    Status.REQ_RECORD -> "ثبت شد"
    else -> s
}
