package ir.goldpayamak.core

data class Party(val name: String, val phone: String)

enum class Kind { ORIGINAL, CORRECTION, CANCEL }

data class Planned(val party: Party, val isSelf: Boolean, val kind: Kind, val text: String, val transferAmount: TransferAmount? = null)

/**
 * حلقهٔ طرف‌ها: [طرف۱، کاربر(طرف۲)، طرف۳، طرف۴، ...]
 * هر نفر: «از قبلی بگیر، بده به بعدی، با واشر بقیه (از بعد از نفر بعدی به ترتیب)».
 */
object Ring {
    const val USER_INDEX = 1
    const val MIN_PARTIES = 3
    const val MAX_PARTIES = 10

    // قالب‌ها در یک جا ثابت نگه داشته شده‌اند تا راحت تغییر کنند.
    const val RECIPIENT_TEMPLATE = "{name}\nاز {from} بگیر بده به {to}"
    const val SELF_TEMPLATE = "{name}\nاز {from} گرفتم دادم به {to}"
    const val WASHERS_TEMPLATE = " با واشر {list}"
    const val AND = " و "

    fun sentence(ring: List<Party>, index: Int): String {
        val n = ring.size
        require(n >= MIN_PARTIES) { "حداقل ۳ نفر لازم است" }
        require(index in 0 until n)
        val from = ring[(index - 1 + n) % n].name
        val to = ring[(index + 1) % n].name
        val washers = (2..n - 2).map { ring[(index + it) % n].name }
        val template = if (index == USER_INDEX) SELF_TEMPLATE else RECIPIENT_TEMPLATE
        val base = template.replace("{name}", ring[index].name).replace("{from}", from).replace("{to}", to)
        return if (washers.isEmpty()) base
        else base + WASHERS_TEMPLATE.replace("{list}", washers.joinToString(AND))
    }
}

object MessageText {
    const val CORRECTION_PREFIX = "\u2757\u2757 اصلاحیه" // ❗❗
    const val NOTE_LABEL = "توضیحات : "
    const val CANCEL_PREFIX = "\u274C\u274C کنسلی" // ❌❌

    private const val TRANSFER_CORRECTION_PREFIX = "حواله زیر اصلاح شد \u26A0\uFE0F"
    private const val TRANSFER_CANCEL_PREFIX = "حواله زیر کنسل شد \u274C\uFE0F"

    /**
     * پیشوند اصلاحیه یا کنسلی، نام در خط جدا، جملهٔ حواله، یک خط خالی،
     * توضیحات اختیاری و سپس مقدار حواله با واحد آن
     */
    fun body(
        kind: Kind,
        sentence: String,
        amount: TransferAmount,
        note: String = "",
        amountChanged: Boolean = false,
    ): String = buildString {
        appendPrefix(kind, TRANSFER_CANCEL_PREFIX, TRANSFER_CORRECTION_PREFIX)
        append(sentence).append("\n\n")
        if (note.isNotBlank()) append(NOTE_LABEL).append(note.trim()).append('\n')
        if (kind == Kind.CORRECTION && amountChanged) {
            val correctedAmount = when (amount) {
                is TransferAmount.Toman -> "مبلغ صحیح : ${Price.format(amount.value)}"
                is TransferAmount.GoldGrams -> "گرم صحیح : ${amount.formatNumber()}"
            }
            append(correctedAmount).append(" \u2705\uFE0F")
        } else {
            append(amount.format())
        }
    }

    internal fun StringBuilder.appendPrefix(
        kind: Kind,
        cancelPrefix: String = CANCEL_PREFIX,
        correctionPrefix: String = CORRECTION_PREFIX,
    ) {
        when (kind) {
            Kind.CORRECTION -> append(correctionPrefix).append('\n')
            Kind.CANCEL -> append(cancelPrefix).append('\n')
            Kind.ORIGINAL -> return
        }
    }
}

object Planner {
    private fun build(kind: Kind, ring: List<Party>, amount: TransferAmount, note: String = ""): List<Planned> =
        ring.mapIndexed { i, p ->
            Planned(p, i == Ring.USER_INDEX, kind, MessageText.body(kind, Ring.sentence(ring, i), amount, note), amount)
        }

    fun original(ring: List<Party>, amount: TransferAmount, note: String = "") =
        build(Kind.ORIGINAL, ring, amount, note)

    fun cancel(ring: List<Party>, amount: TransferAmount, note: String = "") =
        build(Kind.CANCEL, ring, amount, note)

    /**
     * اصلاحیه: همهٔ طرف‌های حلقهٔ جدید متن جدید می‌گیرند (قدیمی‌ها «اصلاحیه»، تازه‌واردها پیام اصلی)،
     * و کسانی که حذف شده‌اند پیام «کنسلی» با متن قبلی خودشان می‌گیرند.
     */
    fun correction(oldRing: List<Party>, oldAmount: TransferAmount, newRing: List<Party>, newAmount: TransferAmount, note: String = ""): List<Planned> {
        fun Party.phoneKey() = Phone.normalize(phone) ?: phone

        val oldByPhone = oldRing.indices.filter { it != Ring.USER_INDEX }.groupBy { oldRing[it].phoneKey() }
        val newPhoneCounts = newRing.indices.filter { it != Ring.USER_INDEX }
            .groupingBy { newRing[it].phoneKey() }.eachCount()
        val matchedOld = BooleanArray(oldRing.size)
        val result = ArrayList<Planned>()
        newRing.forEachIndexed { i, p ->
            val self = i == Ring.USER_INDEX
            val oldIndex = if (self) null else {
                val phone = p.phoneKey()
                val candidates = oldByPhone[phone].orEmpty()
                // شمارهٔ مشترک: هر نام فقط با یک طرف از نسخهٔ قبلی جفت می‌شود.
                val shared = candidates.size > 1 || newPhoneCounts.getValue(phone) > 1
                candidates.firstOrNull { !matchedOld[it] && (!shared || oldRing[it].name == p.name) }
            }
            if (oldIndex != null) matchedOld[oldIndex] = true
            val kind = if (self || oldIndex != null) Kind.CORRECTION else Kind.ORIGINAL
            val message = MessageText.body(
                kind, Ring.sentence(newRing, i), newAmount, if (kind == Kind.CORRECTION) note else "",
                amountChanged = oldAmount != newAmount,
            )
            result += Planned(p, self, kind, message, newAmount)
        }
        oldRing.forEachIndexed { i, p ->
            if (i != Ring.USER_INDEX && !matchedOld[i]) {
                result += Planned(p, false, Kind.CANCEL, MessageText.body(Kind.CANCEL, Ring.sentence(oldRing, i), oldAmount, note), oldAmount)
            }
        }
        return result
    }

    /** خطاهای فرم؛ لیست خالی یعنی معتبر. ring باید شامل کاربر در اندیس ۱ باشد. */
    fun validate(ring: List<Party>): List<String> {
        val errors = ArrayList<String>()
        if (ring.size < Ring.MIN_PARTIES) errors += "حداقل ۳ نفر لازم است"
        if (ring.size > Ring.MAX_PARTIES) errors += "حداکثر ${Ring.MAX_PARTIES} نفر مجاز است"
        val others = ring.filterIndexed { i, _ -> i != Ring.USER_INDEX }
        if (others.any { it.name.isBlank() }) errors += "نام همهٔ طرف‌ها را وارد کنید"
        if (others.any { Phone.normalize(it.phone) == null }) errors += "شمارهٔ همهٔ طرف‌ها باید موبایل معتبر باشد"
        return errors
    }
}
