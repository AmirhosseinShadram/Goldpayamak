package ir.goldpayamak.core

import java.time.LocalDate
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class CoreTest {
    private fun ring(n: Int): List<Party> {
        // ring[1] = کاربر (طرف ۲)
        val names = (1..n).map { "P$it" }
        return names.map { Party(it, "") }
    }

    @Test fun fivePartyRingMatchesSpec() {
        val r = ring(5)
        assertEquals("P1\nاز P5 بگیر بده به P2 با واشر P3 و P4", Ring.sentence(r, 0))
        assertEquals("P2\nاز P1 گرفتم دادم به P3 با واشر P4 و P5", Ring.sentence(r, 1)) // خود کاربر
        assertEquals("P3\nاز P2 بگیر بده به P4 با واشر P5 و P1", Ring.sentence(r, 2))
        assertEquals("P4\nاز P3 بگیر بده به P5 با واشر P1 و P2", Ring.sentence(r, 3))
        assertEquals("P5\nاز P4 بگیر بده به P1 با واشر P2 و P3", Ring.sentence(r, 4))
    }

    @Test fun threePartyHasNoWashers() {
        val r = ring(3)
        assertEquals("P1\nاز P3 بگیر بده به P2", Ring.sentence(r, 0))
        assertEquals("P2\nاز P1 گرفتم دادم به P3", Ring.sentence(r, 1))
        assertEquals("P3\nاز P2 بگیر بده به P1", Ring.sentence(r, 2))
    }

    @Test fun sixPartyAddsWasher() {
        val r = ring(6)
        assertEquals("P2\nاز P1 گرفتم دادم به P3 با واشر P4 و P5 و P6", Ring.sentence(r, 1))
        assertEquals("P1\nاز P6 بگیر بده به P2 با واشر P3 و P4 و P5", Ring.sentence(r, 0))
    }

    @Test fun bodyLayout() {
        assertEquals("جمله\n\n۱۲۰,۰۰۰ تومان", MessageText.body(Kind.ORIGINAL, "جمله", TransferAmount.Toman(120000)))
        assertEquals("حواله زیر اصلاح شد ⚠️\nجمله\n\n۱۲۰,۰۰۰ تومان", MessageText.body(Kind.CORRECTION, "جمله", TransferAmount.Toman(120000)))
        assertEquals("حواله زیر اصلاح شد ⚠️\nجمله\n\nتوضیحات : قیمت عوض شد\n۱۲۰,۰۰۰ تومان", MessageText.body(Kind.CORRECTION, "جمله", TransferAmount.Toman(120000), "  قیمت عوض شد "))
        assertEquals("حواله زیر کنسل شد ❌️\nجمله\n\n۱۲۰,۰۰۰ تومان", MessageText.body(Kind.CANCEL, "جمله", TransferAmount.Toman(120000), " "))
        assertEquals("جمله\n\nتوضیحات : بابت حواله\n۱۲۰,۰۰۰ تومان", MessageText.body(Kind.ORIGINAL, "جمله", TransferAmount.Toman(120000), "بابت حواله"))
    }

    @Test fun priceFormatAndParse() {
        assertEquals("۱", Price.format(1))
        assertEquals("۹۹۹", Price.format(999))
        assertEquals("۱,۰۰۰", Price.format(1000))
        assertEquals("۱۲۰,۰۰۰", Price.format(120000))
        assertEquals("۱,۲۳۴,۵۶۷", Price.format(1234567))
        assertEquals(120000L, Price.parse("۱۲۰۰۰۰"))
        assertEquals(120000L, Price.parse("١٢٠٬٠٠٠"))
        assertEquals(120000L, Price.parse("120,000"))
        assertNull(Price.parse(""))
        assertNull(Price.parse("0"))
        assertNull(Price.parse("12a"))
        assertNull(Price.parse("-5"))
    }

    @Test fun phoneNormalize() {
        assertEquals("09123456789", Phone.normalize("09123456789"))
        assertEquals("09123456789", Phone.normalize("+98 912 345 6789"))
        assertEquals("09123456789", Phone.normalize("0098-912-345-6789"))
        assertEquals("09123456789", Phone.normalize("۰۹۱۲۳۴۵۶۷۸۹"))
        assertEquals("09123456789", Phone.normalize("9123456789"))
        assertNull(Phone.normalize("02112345678"))
        assertNull(Phone.normalize("0912"))
    }

    @Test fun jalaliKnownDates() {
        assertEquals(JDate(1403, 1, 1), Jalali.fromGregorian(2024, 3, 20))
        assertEquals(JDate(1404, 1, 1), Jalali.fromGregorian(2025, 3, 21))
        assertEquals(JDate(1405, 9, 1), Jalali.fromGregorian(2026, 11, 22))
        assertEquals(LocalDate.of(2026, 11, 22), Jalali.toGregorian(1405, 9, 1))
        assertEquals(LocalDate.of(2024, 3, 20), Jalali.toGregorian(1403, 1, 1))
        assertEquals("۱۴۰۵/۰۹/۰۱", JDate(1405, 9, 1).format())
    }

    @Test fun jalaliRoundTrip() {
        var d = LocalDate.of(2018, 1, 1)
        while (d.isBefore(LocalDate.of(2032, 1, 1))) {
            val j = Jalali.fromLocalDate(d)
            assertEquals(d, Jalali.toGregorian(j.y, j.m, j.d), "round trip $d -> $j")
            d = d.plusDays(1)
        }
    }

    @Test fun jalaliLeapAndParse() {
        assertTrue(Jalali.isLeap(1403))
        assertTrue(!Jalali.isLeap(1404))
        assertEquals(JDate(1405, 9, 1), Jalali.parse("۱۴۰۵/۰۹/۰۱"))
        assertEquals(JDate(1403, 12, 30), Jalali.parse("1403-12-30"))
        assertNull(Jalali.parse("1404/12/30"))
        assertNull(Jalali.parse("1404/13/01"))
        assertNull(Jalali.parse("abc"))
        val s = Jalali.startOfDayMillis(JDate(1405, 9, 1))
        val e = Jalali.endOfDayMillis(JDate(1405, 9, 1))
        assertEquals(24L * 3600 * 1000 - 1, e - s)
    }

    @Test fun correctionPlan() {
        val old = listOf(Party("A", "0911"), Party("Me", ""), Party("C", "0913"), Party("D", "0914"))
        // D حذف، E اضافه
        val new = listOf(Party("A", "0911"), Party("Me", ""), Party("C", "0913"), Party("E", "0915"))
        val plan = Planner.correction(old, TransferAmount.Toman(100), new, TransferAmount.Toman(200), "ببخشید")
        val byPhone = plan.associateBy { it.party.phone + it.kind }
        assertEquals(Kind.CORRECTION, byPhone["0911CORRECTION"]!!.kind)
        assertEquals(Kind.ORIGINAL, byPhone["0915ORIGINAL"]!!.kind)
        val cancel = byPhone["0914CANCEL"]!!
        assertTrue(cancel.text.contains("۱۰۰ تومان"))
        assertTrue(cancel.text.contains("ببخشید"))
        assertTrue(plan.filter { it.kind == Kind.CORRECTION }.all { it.text.contains("ببخشید") })
        assertTrue(plan.filter { it.kind == Kind.ORIGINAL }.none { it.text.contains("ببخشید") })
        assertTrue(cancel.text.startsWith("حواله زیر کنسل شد ❌️\nD\nاز C بگیر"))
        assertTrue(cancel.text.endsWith("\n\nتوضیحات : ببخشید\n۱۰۰ تومان"))
        assertEquals(5, plan.size) // ۴ نفر جدید (شامل خود کاربر) + ۱ لغو
        assertTrue(plan.any { it.isSelf })
    }

    @Test fun sharedPhoneReceivesEachPartyMessage() {
        val phone = "09111111111"
        val ring = listOf(Party("A", phone), Party("Me", ""), Party("B", phone))
        val amount = TransferAmount.Toman(100)

        val original = Planner.original(ring, amount).filterNot { it.isSelf }
        assertEquals(listOf("A", "B"), original.map { it.party.name })
        assertTrue(original.all { it.party.phone == phone && it.text.startsWith(it.party.name + "\n") })
        assertEquals(listOf("A", "B"), Planner.cancel(ring, amount).filterNot { it.isSelf }.map { it.party.name })
    }

    @Test fun correctionMatchesEachPartyOnSharedPhone() {
        val phone = "09111111111"
        val a = Party("A", phone)
        val b = Party("B", phone)
        val c = Party("C", phone)
        val self = Party("Me", "")
        val old = listOf(a, self, b)
        val new = listOf(b, self, c)
        val amount = TransferAmount.Toman(100)
        val plan = Planner.correction(old, amount, new, amount).filterNot { it.isSelf }

        assertEquals(listOf(b to Kind.CORRECTION, c to Kind.ORIGINAL, a to Kind.CANCEL),
            plan.map { it.party to it.kind })

        val identical = Planner.correction(listOf(a, self, a), amount,
            listOf(a, self, Party("Other", "09122222222")), amount)
        assertEquals(listOf(Kind.CORRECTION, Kind.CANCEL), identical.filter { it.party == a }.map { it.kind })
    }

    @Test fun cancelPlan() {
        val r = listOf(Party("A", "0911"), Party("Me", ""), Party("C", "0913"))
        val plan = Planner.cancel(r, TransferAmount.Toman(5000))
        assertEquals(3, plan.size)
        assertTrue(plan.all { it.kind == Kind.CANCEL })
    }

    @Test fun validation() {
        val ok = listOf(Party("A", "09111111111"), Party("Me", ""), Party("C", "09122222222"))
        assertEquals(emptyList(), Planner.validate(ok))
        val dup = listOf(Party("A", "09111111111"), Party("Me", ""), Party("C", "+989111111111"))
        assertEquals(emptyList(), Planner.validate(dup))
        assertTrue(Planner.validate(listOf(Party("A", "09111111111"), Party("Me", ""))).isNotEmpty())
    }

    @Test fun goldMessages() {
        val a = GoldData(Party("سینا", "09111111111"), GoldSide.SELL, 600000, 10000000)
        assertEquals("بابت امیر فروختم به سینا ۶۰۰,۰۰۰ تومان در فی طلایی ۱۰,۰۰۰,۰۰۰ تومان", Gold.original("امیر", a).single().text)
        val b = a.copy(side = GoldSide.BUY, amount = 700000)
        assertEquals("بابت امیر خریدم از سینا ۷۰۰,۰۰۰ تومان در فی طلایی ۱۰,۰۰۰,۰۰۰ تومان", Gold.original("امیر", b).single().text)
        assertEquals("❗❗ اصلاحیه\nبابت امیر خریدم از سینا ۷۰۰,۰۰۰ تومان در فی طلایی ۱۰,۰۰۰,۰۰۰ تومان\n\nتوضیحات : مبلغ عوض شد",
            Gold.correction("امیر", b, "مبلغ عوض شد").single().text)
        val c = Gold.cancel("امیر", a).single()
        assertEquals(Kind.CANCEL, c.kind)
        assertTrue(c.text.startsWith("❌❌ کنسلی\nبابت امیر فروختم"))
        // گیرندهٔ جدید: فقط یک اصلاحیه برای گیرندهٔ جدید، چیزی به قبلی نمی‌رود
        val other = b.copy(party = Party("رضا", "09122222222"))
        val plan = Gold.correction("امیر", other)
        assertEquals(1, plan.size)
        assertEquals(Kind.CORRECTION, plan.single().kind)
        assertEquals("09122222222", plan.single().party.phone)
        assertTrue(Gold.validate(a.copy(amount = 0)).isNotEmpty())
        assertTrue(Gold.validate(a).isEmpty())
    }

    @Test fun historySearchNormalizesAmountsAcrossKeyboards() {
        listOf("101000000", "101,000,000", "۱۰۱٬۰۰۰٬۰۰۰", "١٠١،٠٠٠،٠٠٠", "101 000 000", "101 000 000", "⁦101000000⁩").forEach {
            assertEquals("101000000", TextNorm.history(it))
        }
        assertEquals("12.035", TextNorm.history("۱۲٫۰۳۵"))
        assertEquals("12.035", TextNorm.history("12.035"))
        assertEquals("علی اکبری", TextNorm.history("علي اكبري"))
    }

    @Test fun searchNormalize() {
        assertEquals("علی ۱", TextNorm.fa("علي ١").replace("1", "۱"))
        assertEquals("0912", TextNorm.fa("۰۹۱۲"))
    }
}

class TransferAmountTest {
    @Test fun parsesGoldWeightWithoutRounding() {
        val gold = requireNotNull(TransferAmount.GoldGrams.parse("۱۲٫۰۳۵۰"))
        assertEquals("۱۲٫۰۳۵ گرم طلا", gold.format())
        assertEquals(gold, TransferAmount.GoldGrams.parse("١٢.٠٣٥"))
        listOf("", "0", "-1", "1e3", "1,5", "1.2.3").forEach {
            assertNull(TransferAmount.GoldGrams.parse(it))
        }
    }

    @Test fun correctionShowsCorrectedWeightOnlyWhenAmountChanges() {
        val originalRing = listOf(Party("الف", "09111111111"), Party("من", ""), Party("ب", "09222222222"))
        val renamedRing = originalRing.toMutableList().apply { this[2] = this[2].copy(name = "ج") }
        val original = requireNotNull(TransferAmount.GoldGrams.parse("0.125"))
        val revised = requireNotNull(TransferAmount.GoldGrams.parse("0.250"))
        val changed = Planner.correction(originalRing, original, originalRing, revised, "اصلاح وزن").first().text
        assertEquals("حواله زیر اصلاح شد ⚠️\nالف\nاز ب بگیر بده به من\n\nتوضیحات : اصلاح وزن\nگرم صحیح : ۰٫۲۵ ✅️", changed)

        val unchanged = Planner.correction(originalRing, original, renamedRing, original).first().text
        assertEquals("حواله زیر اصلاح شد ⚠️\nالف\nاز ج بگیر بده به من\n\n۰٫۱۲۵ گرم طلا", unchanged)
    }

    @Test fun correctionUsesPreviousAmountOnlyForRemovedRecipient() {
        val first = Party("الف", "09111111111")
        val self = Party("من", "")
        val removed = Party("ب", "09222222222")
        val added = Party("ج", "09333333333")
        val oldRing = listOf(first, self, removed)
        val newRing = listOf(first, self, added)
        val gold = requireNotNull(TransferAmount.GoldGrams.parse("0.125"))
        val toman = TransferAmount.Toman(5000)
        val plan = Planner.correction(oldRing, gold, newRing, toman)
        assertEquals("الف\nاز ب بگیر بده به من\n\n۰٫۱۲۵ گرم طلا", Planner.original(oldRing, gold).first().text)
        assertEquals("حواله زیر کنسل شد ❌️\nالف\nاز ب بگیر بده به من\n\n۰٫۱۲۵ گرم طلا",
            Planner.cancel(oldRing, gold).first().text)
        assertTrue(plan.filter { it.party != removed }.all { it.transferAmount == toman })
        assertTrue(plan.filter { it.kind == Kind.CORRECTION }.all { it.text.endsWith("مبلغ صحیح : ۵,۰۰۰ ✅️") })
        assertTrue(plan.single { it.party == added }.text.endsWith("۵,۰۰۰ تومان"))
        val cancellation = plan.single { it.party == removed }
        assertEquals(Kind.CANCEL, cancellation.kind)
        assertEquals(gold, cancellation.transferAmount)
        assertTrue(cancellation.text.endsWith("۰٫۱۲۵ گرم طلا"))
    }
}
