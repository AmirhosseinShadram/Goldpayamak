package ir.goldpayamak.core

enum class ReplyDecision { CONFIRMED, DISPUTED }
enum class ConfirmationState { WAITING, COMPLETE, DISPUTED, CANCELLED }

fun confirmationState(replies: List<ReplyDecision?>, cancelled: Boolean): ConfirmationState = when {
    cancelled -> ConfirmationState.CANCELLED
    ReplyDecision.DISPUTED in replies -> ConfirmationState.DISPUTED
    replies.isNotEmpty() && replies.all { it == ReplyDecision.CONFIRMED } -> ConfirmationState.COMPLETE
    else -> ConfirmationState.WAITING
}

fun Planned.needsConfirmation(isTransfer: Boolean): Boolean = isTransfer && !isSelf && kind != Kind.CANCEL

const val CONFIRMATION_WINDOW_MILLIS = 24 * 60 * 60 * 1000L

fun isConfirmationOpen(sentAt: Long?, receivedAt: Long): Boolean =
    sentAt != null && sentAt > 0 && receivedAt >= sentAt && receivedAt - sentAt < CONFIRMATION_WINDOW_MILLIS

// Find the free value at the requested rank in a sorted set of same-width codes.
fun unusedTrackingCode(used: List<String>, width: Int, rank: Long): String {
    var value = rank
    for (code in used) {
        if (code.toLong() > value) break
        value++
    }
    return value.toString().padStart(width, '0')
}

data class SmsConfirmation(val trackingCode: String, val decision: ReplyDecision)

private val numericReplyPattern = Regex("""([12])([0-9]{4,18})""")
private val replyPattern = Regex("""(تایید|مغایرت)\s+([0-9]{6}|[A-Fa-f0-9]{12}-[0-9]{1,2})""")

fun parseSmsConfirmation(body: String): SmsConfirmation? {
    if (body.length > 200) return null
    val normalized = TextNorm.fa(body)
        .replace("تأیید", "تایید")
        .replace("تائید", "تایید")
        .filterNot { it in "\u200c\u200e\u200f\u061c\u2066\u2067\u2068\u2069" }
    val clean = normalized.trim()
    numericReplyPattern.matchEntire(clean)?.let { reply ->
        val decision = if (reply.groupValues[1] == "1") ReplyDecision.CONFIRMED else ReplyDecision.DISPUTED
        return SmsConfirmation(reply.groupValues[2], decision)
    }
    val match = replyPattern.matchEntire(clean) ?: return null
    val decision = if (match.groupValues[1] == "تایید") ReplyDecision.CONFIRMED else ReplyDecision.DISPUTED
    return SmsConfirmation(match.groupValues[2].uppercase(), decision)
}

fun smsConfirmationPhone(address: String): String? {
    val number = Digits.toLatin(address.trim()).filterNot { it in " -()" }
    if (!Regex("""\+?[0-9]+""").matches(number)) return null
    return Phone.normalize(number)
}

fun smsWithConfirmation(text: String, code: String?): String {
    if (code == null) return text
    val instructions = if (code.all { it in '0'..'9' }) {
        "تأیید: 1$code\nمغایرت: 2$code\nفقط عدد را پاسخ دهید."
    } else {
        "پاسخ: «تأیید $code» یا «مغایرت $code»"
    }
    return "$text\n\n$instructions\nبرای اعلام وضعیت حواله تا ۲۴ ساعت فرصت دارید."
}
