package ir.goldpayamak.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import kotlin.test.assertNull

class ConfirmationTest {
    @Test
    fun confirmationRequiresEveryPartyAndCancellationTakesPriority() {
        val yes = ReplyDecision.CONFIRMED
        assertEquals(ConfirmationState.WAITING, confirmationState(listOf(yes, null), false))
        assertEquals(ConfirmationState.WAITING, confirmationState(emptyList(), false))
        assertEquals(ConfirmationState.DISPUTED, confirmationState(listOf(yes, ReplyDecision.DISPUTED), false))
        assertEquals(ConfirmationState.COMPLETE, confirmationState(listOf(yes, yes), false))
        assertEquals(ConfirmationState.CANCELLED, confirmationState(listOf(yes, yes), true))
    }

    @Test
    fun sendsInstructionsOnlyToRelevantRecipients() {
        val party = Planned(Party("پرهام", "09120000000"), false, Kind.ORIGINAL, "نمونه")
        assertTrue(party.needsConfirmation(isTransfer = true))
        assertFalse(party.copy(isSelf = true).needsConfirmation(isTransfer = true))
        assertFalse(party.copy(kind = Kind.CANCEL).needsConfirmation(isTransfer = true))
        assertFalse(party.needsConfirmation(isTransfer = false))
        assertEquals("نمونه", smsWithConfirmation("نمونه", null))
        assertEquals("نمونه\n\nتأیید: 10482\nمغایرت: 20482\nفقط عدد را پاسخ دهید.\nبرای اعلام وضعیت حواله تا ۲۴ ساعت فرصت دارید.", smsWithConfirmation("نمونه", "0482"))
    }

    @Test
    fun parsesShortAndPreviouslySentCodesWithoutAcceptingUnrelatedTexts() {
        assertEquals(SmsConfirmation("048215", ReplyDecision.CONFIRMED), parseSmsConfirmation("  تأیید ۰۴۸۲۱۵  "))
        assertEquals(SmsConfirmation("048215", ReplyDecision.DISPUTED), parseSmsConfirmation("مغايرت ٠٤٨٢١٥"))
        assertEquals(SmsConfirmation("ABCDEF123456-3", ReplyDecision.CONFIRMED), parseSmsConfirmation("تایید abcdef123456-3"))
        assertEquals(SmsConfirmation("0482", ReplyDecision.CONFIRMED), parseSmsConfirmation("۱۰۴۸۲"))
        assertEquals(SmsConfirmation("04821", ReplyDecision.DISPUTED), parseSmsConfirmation("204821"))
        assertEquals(SmsConfirmation("048215", ReplyDecision.CONFIRMED), parseSmsConfirmation("1048215"))
        assertNull(parseSmsConfirmation("تأیید 4821"))
        assertNull(parseSmsConfirmation("048215"))
        assertNull(parseSmsConfirmation("1482"))
        assertNull(parseSmsConfirmation("30482"))
        assertNull(parseSmsConfirmation("تایید 048215 را نمی‌فرستم"))
        assertNull(parseSmsConfirmation("کد شما 048215"))
    }

    @Test
    fun acceptsRepliesFromSendTimeUntilThe24HourDeadline() {
        val sent = 1_000L
        assertFalse(isConfirmationOpen(null, sent))
        assertFalse(isConfirmationOpen(sent, sent - 1))
        assertTrue(isConfirmationOpen(sent, sent))
        assertTrue(isConfirmationOpen(sent, sent + CONFIRMATION_WINDOW_MILLIS - 1))
        assertFalse(isConfirmationOpen(sent, sent + CONFIRMATION_WINDOW_MILLIS))
    }

    @Test
    fun canFindTheLastUnusedFourDigitCodeAndKeepsLeadingZeroes() {
        val used = (0..9999).filter { it != 42 }.map { it.toString().padStart(4, '0') }
        assertEquals("0042", unusedTrackingCode(used, 4, 0))
        assertEquals("00000", unusedTrackingCode(emptyList(), 5, 0))
        assertEquals("0003", unusedTrackingCode(listOf("0000", "0002"), 4, 1))
    }

    @Test
    fun normalizesInternationalPhoneNumbersButRejectsSenderLabels() {
        assertEquals("09120000000", smsConfirmationPhone("+98 912-000-0000"))
        assertEquals("09120000000", smsConfirmationPhone("۰۹۱۲۰۰۰۰۰۰۰"))
        assertNull(smsConfirmationPhone("Shop09120000000"))
        assertNull(smsConfirmationPhone("10001234"))
    }
}
