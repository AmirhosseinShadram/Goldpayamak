package ir.goldpayamak.app.sms

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.provider.Telephony
import android.util.Log
import kotlinx.coroutines.CancellationException
import ir.goldpayamak.app.data.Repo
import ir.goldpayamak.core.parseSmsConfirmation
import ir.goldpayamak.core.smsConfirmationPhone
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

class SmsConfirmationReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Telephony.Sms.Intents.SMS_RECEIVED_ACTION) return
        val messages = Telephony.Sms.Intents.getMessagesFromIntent(intent)?.filterNotNull().orEmpty()
        val first = messages.firstOrNull() ?: return
        val sender = smsConfirmationPhone(first.originatingAddress ?: return) ?: return
        if (messages.any { it.originatingAddress != first.originatingAddress }) return
        val response = parseSmsConfirmation(messages.joinToString("") { it.messageBody.orEmpty() }) ?: return
        val receivedAt = System.currentTimeMillis()
        val pending = goAsync()
        val app = context.applicationContext
        CoroutineScope(Dispatchers.IO).launch {
            try {
                Repo(app).recordSmsConfirmation(sender, response, first.timestampMillis, receivedAt)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                Log.w("SmsConfirmationReceiver", "Unable to record SMS confirmation")
            } finally {
                pending.finish()
            }
        }
    }
}
