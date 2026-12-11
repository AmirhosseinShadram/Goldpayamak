package ir.goldpayamak.app.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.text.font.FontWeight
import ir.goldpayamak.app.AppViewModel
import ir.goldpayamak.app.BuildConfig
import ir.goldpayamak.app.R
import ir.goldpayamak.app.data.ActivationResult
import ir.goldpayamak.core.Digits

const val CODE_LENGTH = 12

/** فقط رقم (فارسی/عربی هم پذیرفته و به لاتین تبدیل می‌شود)، حداکثر ۱۲ رقم */
private fun cleanCode(s: String) = Digits.toLatin(s).filter { it in '0'..'9' }.take(CODE_LENGTH)

/** فعال‌سازی یک‌باره با کد ۱۲ رقمی یک‌بارمصرف. بعد از موفقیت دیگر نمایش داده نمی‌شود. */
@Composable
fun AuthScreen(vm: AppViewModel) {
    Scaffold(
        topBar = {
            if (BuildConfig.OFFLINE_LICENSE) {
                Box(Modifier.fillMaxWidth().statusBarsPadding().padding(horizontal = 20.dp, vertical = 8.dp)) {
                    if (vm.showActivation || vm.displayName.isNotBlank()) {
                        Image(painterResource(R.drawable.gold_bars), contentDescription = null,
                            modifier = Modifier.align(Alignment.CenterStart).size(44.dp))
                    }
                    SupportCallButton(Modifier.align(Alignment.CenterEnd))
                }
            } else {
                Box(Modifier.fillMaxWidth().statusBarsPadding().padding(horizontal = 12.dp)) {
                    SupportCallButton(Modifier.align(Alignment.CenterEnd))
                }
            }
        },
    ) { insets ->
        val content = Modifier.padding(insets).consumeWindowInsets(insets)
        if (BuildConfig.OFFLINE_LICENSE) {
            OfflineActivationForm(vm, content.imePadding())
        } else {
            ActivationForm(vm, content)
        }
    }
}

@Composable
private fun ActivationForm(vm: AppViewModel, modifier: Modifier = Modifier) {
    var name by remember { mutableStateOf(vm.displayName.ifBlank { if (BuildConfig.CONFIRMATION_PREVIEW) "فرستندهٔ نمونه" else "" }) }
    var code by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }

    Column(
        modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterVertically),
    ) {
        Text(
            "برای دریافت کد فعال‌سازی یا راهنمایی، روی آیکن پشتیبانی بزنید.",
            style = MaterialTheme.typography.bodyMedium,
        )
        if (BuildConfig.DEMO) {
            Text(if (BuildConfig.CONFIRMATION_PREVIEW) "به گلدپیامک خوش آمدید" else "نسخهٔ دمو",
                style = MaterialTheme.typography.headlineMedium)
            Text(
                if (BuildConfig.CONFIRMATION_PREVIEW) "تأیید و مغایرت طرف‌های حواله را با دادهٔ نمونه امتحان کنید. در این نسخه پیامک واقعی ارسال نمی‌شود."
                else "این نسخه فقط برای آزمایش است و کد فعال‌سازی نمی‌خواهد. پیامک‌ها واقعاً ارسال می‌شوند؛ برای تست از شماره‌های خودتان استفاده کنید."
            )
            OutlinedTextField(name, { name = it }, label = { Text("نام شما (اول هر پیامک می‌آید)") },
                singleLine = true, modifier = Modifier.fillMaxWidth())
            Button(modifier = Modifier.fillMaxWidth(), enabled = name.isNotBlank(), onClick = { vm.activateDemo(name) }) { Text("ورود به دمو") }
            return@Column
        }
        Text("فعال‌سازی برنامه", style = MaterialTheme.typography.headlineMedium)
        Text("کد ۱۲ رقمی که به شما داده شده را وارد کنید. کد فقط یک بار قابل استفاده است و بعد از فعال‌سازی دیگر لازم نیست وارد شود (تا وقتی برنامه را حذف نکنید). برای فعال‌سازی به اینترنت نیاز است.",
            style = MaterialTheme.typography.bodyMedium)
        OutlinedTextField(name, { name = it }, label = { Text("نام شما (اول هر پیامک می‌آید)") },
            singleLine = true, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(code, { code = cleanCode(it) }, label = { Text("کد فعال‌سازی ۱۲ رقمی") },
            singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
            supportingText = { Text("${Digits.toPersian(code.length.toString())} از ${Digits.toPersian(CODE_LENGTH.toString())}") },
            modifier = Modifier.fillMaxWidth())
        error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        Button(
            modifier = Modifier.fillMaxWidth(),
            enabled = code.length == CODE_LENGTH && !vm.activating,
            onClick = {
                if (name.isBlank()) { error = "نام را وارد کنید"; return@Button }
                error = null
                vm.activate(name, code) { r ->
                    error = when (r) {
                        ActivationResult.Ok -> null
                        ActivationResult.Invalid -> "کد نامعتبر است"
                        ActivationResult.Used -> "این کد قبلاً استفاده شده است"
                        ActivationResult.TooMany -> "تلاش‌های زیاد؛ چند دقیقه بعد دوباره امتحان کنید"
                        ActivationResult.NotConfigured -> "آدرس سرور فعال‌سازی در این نسخه تنظیم نشده است"
                        is ActivationResult.NetworkError -> "اتصال به سرور برقرار نشد (${r.detail}). اینترنت را بررسی کنید."
                    }
                }
            },
        ) { Text(if (vm.activating) "در حال بررسی…" else "فعال‌سازی") }
    }
}


@Composable
private fun OfflineActivationForm(vm: AppViewModel, modifier: Modifier = Modifier) {
    var name by rememberSaveable { mutableStateOf(vm.displayName) }
    var license by rememberSaveable { mutableStateOf("") }
    var showName by rememberSaveable { mutableStateOf(false) }
    var invalid by rememberSaveable { mutableStateOf(false) }
    var copied by remember { mutableStateOf(false) }
    var compare by rememberSaveable { mutableStateOf(false) }
    val firstVisit = vm.displayName.isBlank()
    val showLicense = vm.showActivation || !firstVisit
    val clipboard = LocalClipboardManager.current
    val request = vm.offlineRequestCode
    val ready = request != null && license.isNotBlank()
    val welcomeScroll = rememberScrollState()
    val licenseScroll = rememberScrollState()

    BackHandler(enabled = firstVisit && showLicense) { vm.showActivation = false }

    fun activate() {
        if (!ready) return
        if (firstVisit) showName = true
        else invalid = !vm.activateOffline(vm.displayName, license.trim())
    }

    if (showName) {
        fun submit() {
            if (name.isBlank()) return
            showName = false
            if (showLicense) invalid = !vm.activateOffline(name.trim(), license.trim())
            else vm.startOfflineDemo(name.trim())
        }
        AlertDialog(
            onDismissRequest = { showName = false },
            title = { Text("نام فرستنده در پیامک") },
            text = {
                OutlinedTextField(
                    name, { name = it }, label = { Text("نام فرستنده") }, singleLine = true,
                    supportingText = { Text("این نام در متن پیامک‌ها نمایش داده می‌شود.") },
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                    keyboardActions = KeyboardActions(onDone = { submit() }),
                )
            },
            confirmButton = {
                Button(enabled = name.isNotBlank(), onClick = ::submit) {
                    Text(if (showLicense) "فعال‌سازی و ورود" else "شروع دمو")
                }
            },
            dismissButton = { TextButton(onClick = { showName = false }) { Text("انصراف") } },
        )
    }

    Box(modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
        Column(
            Modifier.widthIn(max = 520.dp).fillMaxWidth().verticalScroll(if (showLicense) licenseScroll else welcomeScroll)
                .padding(horizontal = 20.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            if (!showLicense) {
                Card(
                    modifier = Modifier.fillMaxWidth(),
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.primaryContainer),
                ) {
                    Row(
                        Modifier.fillMaxWidth().heightIn(min = 108.dp).padding(horizontal = 16.dp, vertical = 12.dp),
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            "به گلدپیامک خوش آمدید",
                            modifier = Modifier.weight(1f),
                            style = MaterialTheme.typography.titleMedium.copy(fontSize = 20.sp, lineHeight = 28.sp),
                            fontWeight = FontWeight.SemiBold,
                        )
                        Image(painterResource(R.drawable.gold_bars), contentDescription = null, modifier = Modifier.width(118.dp))
                    }
                }
                Button(onClick = { showName = true }, modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp)) {
                    Text("شروع دمو", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                }
                OutlinedButton(onClick = { vm.showActivation = true }, modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp)) {
                    Text("فعال‌سازی نسخهٔ کامل", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                }
                TextButton(onClick = { compare = !compare }, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                    Text("مقایسهٔ نسخه‌ها", modifier = Modifier.weight(1f))
                    Text(if (compare) "⌃" else "⌄")
                }
                if (compare) {
                    OutlinedCard(Modifier.fillMaxWidth()) {
                        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Text("نسخهٔ پایه", fontWeight = FontWeight.Bold)
                            Text("ثبت نامحدود حواله و طلایی با یک نام فرستنده")
                        }
                    }
                    Card(Modifier.fillMaxWidth(), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.primaryContainer)) {
                        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Text("نسخهٔ حرفه‌ای", fontWeight = FontWeight.Bold)
                            Text("ثبت نامحدود با چند نام فرستنده و امکان کار با چند لیست مختلف")
                        }
                    }
                }
                return@Column
            }

            Text("فعال‌سازی نسخهٔ کامل", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
            Text("کد دریافتی نسخهٔ پایه یا حرفه‌ای را وارد کنید.", style = MaterialTheme.typography.bodyMedium)
            if (request == null) {
                Text("شناسهٔ دستگاه در دسترس نیست. برای راهنمایی با پشتیبانی تماس بگیرید.",
                    color = MaterialTheme.colorScheme.error)
                return@Column
            }
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedTextField(
                    license, { license = it; invalid = false }, label = { Text("کد فعال‌سازی") },
                    singleLine = true, isError = invalid,
                    textStyle = MaterialTheme.typography.bodyMedium.copy(textDirection = TextDirection.Ltr),
                    trailingIcon = {
                        TextButton(onClick = {
                            clipboard.getText()?.text?.let { license = it.trim(); invalid = false }
                        }) { Text("چسباندن") }
                    },
                    supportingText = if (invalid) {
                        { Text("کد معتبر نیست. مطمئن شوید کد کامل را وارد کرده‌اید و برای همین گوشی صادر شده.") }
                    } else null,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Ascii, imeAction = ImeAction.Done, autoCorrectEnabled = false),
                    keyboardActions = KeyboardActions(onDone = { activate() }),
                    modifier = Modifier.fillMaxWidth(),
                )
                Button(modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp), enabled = ready, onClick = ::activate) {
                    Text("فعال‌سازی و ورود")
                }
            }
            OutlinedCard(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("برای دریافت کد فعال‌سازی، کد زیر را برای پشتیبانی ارسال کنید.", style = MaterialTheme.typography.bodyMedium)
                    OutlinedTextField(
                        request, {}, readOnly = true, singleLine = true,
                        label = { Text("کد درخواست این گوشی") },
                        textStyle = MaterialTheme.typography.bodyMedium.copy(textDirection = TextDirection.Ltr),
                        trailingIcon = {
                            TextButton(onClick = { clipboard.setText(AnnotatedString(request)); copied = true }) {
                                Text(if (copied) "کپی شد" else "کپی")
                            }
                        },
                        modifier = Modifier.fillMaxWidth(),
                    )
                    SupportCallButton(
                        Modifier.fillMaxWidth().heightIn(min = 56.dp),
                        label = "تماس با پشتیبانی",
                        showIconWithLabel = true,
                    )
                }
            }
        }
    }
}

@Composable
fun DemoAccessCard(vm: AppViewModel) {
    OutlinedCard(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("دموی آفلاین", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
            Text("فرم‌ها و پیش‌نمایش پیامک در دسترس‌اند. برای ثبت و ارسال، نسخهٔ کامل را فعال کنید.",
                style = MaterialTheme.typography.bodyMedium)
            FilledTonalButton(onClick = { vm.showActivation = true }, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                Text("فعال‌سازی نسخهٔ کامل", fontWeight = FontWeight.Bold)
            }
        }
    }
}

@Composable
fun MultipleNamesLicenseDialog(vm: AppViewModel, onDismiss: () -> Unit) {
    var license by remember { mutableStateOf("") }
    var invalid by remember { mutableStateOf(false) }
    val clipboard = LocalClipboardManager.current
    val request = vm.offlineRequestCode

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("ارتقا به حرفه‌ای") },
        text = {
            Column(
                Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text("برای اضافه کردن نام‌های دیگر باید کد لایسنس رو از پشتیبانی دریافت کنید.")
                SupportCallButton(
                    modifier = Modifier.fillMaxWidth(),
                    label = "تماس با پشتیبانی برای گرفتن لایسنس",
                )
                if (request == null) {
                    Text("شناسهٔ دستگاه در دسترس نیست.", color = MaterialTheme.colorScheme.error)
                } else {
                    val latin = TextStyle(textDirection = TextDirection.Ltr)
                    OutlinedTextField(
                        request, {}, readOnly = true, singleLine = true,
                        label = { Text("کد درخواست گوشی") },
                        textStyle = latin, modifier = Modifier.fillMaxWidth(),
                    )
                    TextButton(onClick = { clipboard.setText(AnnotatedString(request)) }) { Text("کپی کد درخواست") }
                    OutlinedTextField(
                        license, { license = it.take(128); invalid = false },
                        singleLine = true, isError = invalid, label = { Text("کد حرفه‌ای یا افزونهٔ چند نام") },
                        textStyle = latin, modifier = Modifier.fillMaxWidth(),
                    )
                    if (invalid) {
                        Text("کد افزونه برای این گوشی معتبر نیست.", color = MaterialTheme.colorScheme.error)
                    }
                }
            }
        },
        confirmButton = {
            TextButton(enabled = request != null && license.isNotBlank(), onClick = {
                if (vm.activateMultipleSenderNames(license)) onDismiss() else invalid = true
            }) { Text("فعال‌سازی") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("بستن") } },
    )
}
