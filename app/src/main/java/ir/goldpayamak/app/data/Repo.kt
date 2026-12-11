package ir.goldpayamak.app.data

import android.content.Context
import androidx.room.withTransaction
import ir.goldpayamak.core.Gold
import ir.goldpayamak.core.GoldData
import ir.goldpayamak.core.GoldSide
import ir.goldpayamak.core.Kind
import ir.goldpayamak.core.Party
import ir.goldpayamak.core.Planned
import ir.goldpayamak.core.Planner
import ir.goldpayamak.core.Ring
import ir.goldpayamak.core.TransferAmount
import ir.goldpayamak.core.ReplyDecision
import ir.goldpayamak.core.SmsConfirmation
import ir.goldpayamak.core.needsConfirmation
import ir.goldpayamak.core.isConfirmationOpen
import ir.goldpayamak.core.unusedTrackingCode
import kotlin.random.asKotlinRandom
import ir.goldpayamak.core.smsConfirmationPhone
import java.security.SecureRandom

class Repo(private val ctx: Context) {
    private val db = AppDb.get(ctx)
    private val codeRandom = SecureRandom().asKotlinRandom()
    val dao = db.dao()

    private fun List<PartyEntity>.toRing() = sortedBy { it.position }.map { Party(it.name, it.phone) }

    suspend fun ringOf(requestId: Long): List<Party> = dao.partiesOnce(requestId).toRing()

    /** درخواست جدید (اصلی) */
    suspend fun createOriginal(userName: String, ring: List<Party>, amount: TransferAmount, note: String = ""): Long =
        saveTransfer(Kind.ORIGINAL, null, userName, ring, amount, Planner.original(ring, amount, note), note.trim())

    /** اصلاحیه روی آخرین نسخهٔ فعال */
    suspend fun createCorrection(parentId: Long, userName: String, newRing: List<Party>, newAmount: TransferAmount, note: String = ""): Long {
        val parent = dao.requestOnce(parentId) ?: error("درخواست پیدا نشد")
        check(dao.childCount(parentId) == 0) { "فقط آخرین نسخه قابل اصلاح است" }
        val oldRing = ringOf(parentId)
        val plan = Planner.correction(oldRing, parent.transferAmount, newRing, newAmount, note)
        return saveTransfer(Kind.CORRECTION, parent, userName, newRing, newAmount, plan, note.trim())
    }

    suspend fun goldOf(requestId: Long): GoldData {
        val r = dao.requestOnce(requestId) ?: error("درخواست پیدا نشد")
        val party = ringOf(requestId).first()
        return GoldData(party, GoldSide.valueOf(r.side), r.price, r.rate)
    }

    suspend fun createGold(userName: String, d: GoldData, note: String): Long =
        save(Kind.ORIGINAL, null, userName, listOf(d.party), d.amount, Gold.original(userName, d, note), "GOLD", d.rate, d.side.name, note.trim())

    suspend fun createGoldCorrection(parentId: Long, userName: String, new: GoldData, note: String = ""): Long {
        val parent = dao.requestOnce(parentId) ?: error("درخواست پیدا نشد")
        check(dao.childCount(parentId) == 0) { "فقط آخرین نسخه قابل اصلاح است" }
        return save(Kind.CORRECTION, parent, userName, listOf(new.party), new.amount,
            Gold.correction(userName, new, note), "GOLD", new.rate, new.side.name, note.trim())
    }

    suspend fun createCancel(parentId: Long, note: String = ""): Long {
        val parent = dao.requestOnce(parentId) ?: error("درخواست پیدا نشد")
        check(dao.childCount(parentId) == 0) { "فقط آخرین نسخه قابل کنسلی است" }
        val userName = parent.userName
        if (parent.type == "GOLD") {
            val old = goldOf(parentId)
            return save(Kind.CANCEL, parent, userName, listOf(old.party), old.amount, Gold.cancel(userName, old, note), "GOLD", old.rate, old.side.name, note.trim())
        }
        val ring = ringOf(parentId)
        val amount = parent.transferAmount
        return saveTransfer(Kind.CANCEL, parent, userName, ring, amount, Planner.cancel(ring, amount, note), note.trim())
    }

    suspend fun queueRetry(requestId: Long) = db.withTransaction {
        check(dao.childCount(requestId) == 0) { "ارسال مجدد فقط برای آخرین نسخه ممکن است." }
        check(!dao.hasQueuedMessages(requestId)) { "منتظر نتیجهٔ ارسال فعلی بمانید." }
        dao.resetFailed(requestId, System.currentTimeMillis())
    }

    suspend fun createConfirmationSample(userName: String): Long = db.withTransaction {
        val parties = listOf(
            Party("پرهام · طرف ۱", "09000000001"),
            Party(userName, ""),
            Party("سینا · طرف ۳", "09000000001"),
            Party("نرگس · طرف ۴", "09000000002"),
        )
        val id = createOriginal(userName, parties, TransferAmount.Toman(12_000_000))
        val firstParty = dao.pendingOf(id).first()
        dao.simulateDelivery(id, System.currentTimeMillis())
        dao.simulateLastFailure(id)
        recordConfirmation(firstParty.id, ReplyDecision.CONFIRMED)
        id
    }

    suspend fun recordConfirmation(messageId: Long, decision: ReplyDecision) = db.withTransaction {
        val message = requireNotNull(dao.messageOnce(messageId)) { "پیام پیدا نشد." }
        check(message.trackingCode != null) { "برای این پیام کد پیگیری صادر نشده است." }
        dao.insertConfirmation(ConfirmationReply(messageId = messageId, decision = decision.name,
            recordedAt = System.currentTimeMillis()))
    }

    suspend fun recordSmsConfirmation(sender: String, response: SmsConfirmation, smsTimestamp: Long, receivedAt: Long) = db.withTransaction {
        val message = dao.messageByTrackingCode(response.trackingCode) ?: return@withTransaction
        if (smsConfirmationPhone(message.phone) != sender || !isConfirmationOpen(message.confirmationSentAt, receivedAt)) return@withTransaction
        if (dao.requestOnce(message.requestId)?.type != "RING") return@withTransaction
        dao.insertConfirmation(
            ConfirmationReply(
                messageId = message.id,
                decision = response.decision.name,
                recordedAt = receivedAt,
                smsId = "${message.id}:$smsTimestamp:${response.decision.name}",
            )
        )
    }

    private suspend fun allocateTrackingCodes(count: Int): List<String> {
        if (count == 0) return emptyList()
        val codes = ArrayList<String>(count)
        var capacity = 10_000L
        for (width in 4..18) {
            if (dao.numericTrackingCodeCount(width) < capacity) {
                val used = dao.numericTrackingCodes(width).toMutableList()
                while (used.size < capacity) {
                    val code = unusedTrackingCode(used, width, codeRandom.nextLong(capacity - used.size))
                    codes.add(code)
                    if (codes.size == count) return codes
                    used.add(-used.binarySearch(code) - 1, code)
                }
            }
            if (width < 18) capacity *= 10
        }
        error("فضای کد پیگیری تکمیل شده است.")
    }

    private suspend fun saveTransfer(
        kind: Kind, parent: RequestEntity?, userName: String, ring: List<Party>,
        amount: TransferAmount, plan: List<Planned>, note: String = "",
    ): Long = save(
        kind, parent, userName, ring, (amount as? TransferAmount.Toman)?.value ?: 0,
        plan, note = note, goldGrams = (amount as? TransferAmount.GoldGrams)?.value,
    )

    private suspend fun save(
        kind: Kind, parent: RequestEntity?, userName: String, ring: List<Party>, price: Long, plan: List<Planned>,
        type: String = "RING", rate: Long = 0, side: String = "", note: String = "", goldGrams: String? = null,
    ): Long = db.withTransaction {
        if (parent != null) {
            check(parent.kind != Kind.CANCEL.name && dao.childCount(parent.id) == 0) {
                "فقط آخرین نسخهٔ فعال قابل تغییر است."
            }
        }
        val now = System.currentTimeMillis()
        val isTransfer = type == "RING"
        val trackingCodes = allocateTrackingCodes(plan.count { it.needsConfirmation(isTransfer) }).iterator()
        val status = if (kind == Kind.CANCEL) Status.REQ_RECORD else Status.REQ_ACTIVE
        val id = dao.insertRequest(
            RequestEntity(rootId = parent?.rootId ?: 0, parentId = parent?.id, kind = kind.name, price = price,
                userName = userName, createdAt = now, status = status, type = type, rate = rate, side = side, note = note, goldGrams = goldGrams)
        )
        if (parent == null) dao.setRoot(id, id)
        dao.insertParties(ring.mapIndexed { i, p ->
            PartyEntity(requestId = id, position = i, name = p.name, phone = p.phone, isSelf = i == Ring.USER_INDEX)
        })
        dao.insertMessages(plan.map { message ->
            val messageAmount = message.transferAmount ?: TransferAmount.Toman(price)
            MessageEntity(
                requestId = id, name = message.party.name, phone = message.party.phone, kind = message.kind.name, text = message.text,
                trackingCode = if (message.needsConfirmation(isTransfer)) trackingCodes.next() else null,
                price = (messageAmount as? TransferAmount.Toman)?.value ?: 0,
                goldGrams = (messageAmount as? TransferAmount.GoldGrams)?.value,
                status = if (message.isSelf) Status.SELF else Status.PENDING, createdAt = now, updatedAt = now,
            )
        })
        if (parent != null && parent.status == Status.REQ_ACTIVE) {
            dao.setRequestStatus(parent.id, if (kind == Kind.CANCEL) Status.REQ_CANCELLED else Status.REQ_SUPERSEDED)
        }
        // برای هر نام و شماره یک مخاطب ذخیره می‌شود.
        ring.forEachIndexed { i, p ->
            if (i != Ring.USER_INDEX) dao.insertContactIgnore(ContactEntity(name = p.name, phone = p.phone))
        }
        id
    }
}
