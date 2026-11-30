package ir.goldpayamak.app.ui

import android.content.ActivityNotFoundException
import android.content.Intent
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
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
                Row(
                    Modifier.fillMaxWidth().statusBarsPadding().padding(horizontal = 20.dp, vertical = 8.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Image(painterResource(R.drawable.gold_bars), contentDescription = null, modifier = Modifier.size(44.dp))
                    SupportCallButton(label = "پشتیبانی", showIconWithLabel = true)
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
    var name by remember { mutableStateOf(vm.displayName) }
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
            Text("نسخهٔ دمو", style = MaterialTheme.typography.headlineMedium)
            Text("این نسخه فقط برای آزمایش است و کد فعال‌سازی نمی‌خواهد. پیامک‌ها واقعاً ارسال می‌شوند؛ برای تست از شماره‌های خودتان استفاده کنید.")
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
    var invalid by rememberSaveable { mutableStateOf(false) }
    var copied by remember { mutableStateOf(false) }
    var shareUnavailable by remember { mutableStateOf(false) }
    val clipboard = LocalClipboardManager.current
    val context = LocalContext.current
    val request = vm.offlineRequestCode
    val ready = name.isNotBlank() && license.isNotBlank()

    fun activate() {
        if (ready) invalid = !vm.activateOffline(name.trim(), license.trim())
    }

    Box(modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
        Column(
            Modifier.widthIn(max = 520.dp).fillMaxWidth().verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Text("فعال‌سازی گلدپیامک", style = MaterialTheme.typography.headlineMedium)
            if (request == null) {
                Text("شناسهٔ دستگاه در دسترس نیست. برای راهنمایی با پشتیبانی تماس بگیرید.",
                    color = MaterialTheme.colorScheme.error)
                return@Column
            }
            OutlinedCard(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("۱. دریافت کد فعال‌سازی", style = MaterialTheme.typography.titleMedium)
                    Text("کد درخواست این گوشی را برای پشتیبانی بفرستید.",
                        style = MaterialTheme.typography.bodyMedium)
                    OutlinedTextField(
                        request, {}, readOnly = true, singleLine = true,
                        label = { Text("کد درخواست این گوشی") },
                        textStyle = MaterialTheme.typography.bodyMedium.copy(textDirection = TextDirection.Ltr),
                        trailingIcon = {
                            TextButton(onClick = {
                                clipboard.setText(AnnotatedString(request))
                                copied = true
                            }) { Text(if (copied) "کپی شد" else "کپی") }
                        },
                        modifier = Modifier.fillMaxWidth(),
                    )
                    TextButton(
                        onClick = {
                            val share = Intent(Intent.ACTION_SEND).apply {
                                type = "text/plain"
                                putExtra(Intent.EXTRA_TEXT, request)
                            }
                            try {
                                context.startActivity(Intent.createChooser(share, "اشتراک‌گذاری کد درخواست"))
                            } catch (_: ActivityNotFoundException) {
                                shareUnavailable = true
                            }
                        },
                        modifier = Modifier.align(Alignment.Start),
                    ) { Text("اشتراک‌گذاری کد درخواست") }
                    if (shareUnavailable) {
                        Text("کد را کپی کنید و در پیام‌رسان بفرستید.", style = MaterialTheme.typography.bodySmall)
                    }
                }
            }

            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("۲. ورود به گلدپیامک", style = MaterialTheme.typography.titleMedium)
                OutlinedTextField(
                    name, { name = it }, label = { Text("نام شما در پیامک") },
                    supportingText = { Text("این نام در پیامک‌های حواله نمایش داده می‌شود.") },
                    singleLine = true, keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next),
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    value = license,
                    onValueChange = { license = it; invalid = false },
                    label = { Text("کد فعال‌سازی دریافتی") },
                    singleLine = true,
                    isError = invalid,
                    textStyle = MaterialTheme.typography.bodyMedium.copy(textDirection = TextDirection.Ltr),
                    trailingIcon = {
                        TextButton(onClick = {
                            clipboard.getText()?.text?.let {
                                license = it.trim()
                                invalid = false
                            }
                        }) { Text("چسباندن") }
                    },
                    supportingText = if (invalid) {
                        { Text("کد معتبر نیست. مطمئن شوید کد کامل را وارد کرده‌اید و برای همین گوشی صادر شده.") }
                    } else null,
                    keyboardOptions = KeyboardOptions(
                        keyboardType = KeyboardType.Ascii, imeAction = ImeAction.Done, autoCorrectEnabled = false,
                    ),
                    keyboardActions = KeyboardActions(onDone = { activate() }),
                    modifier = Modifier.fillMaxWidth(),
                )
                Button(modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp), enabled = ready, onClick = ::activate) {
                    Text("فعال‌سازی و ورود")
                }
                Text(
                    "با داشتن کد، فعال‌سازی به اینترنت نیاز ندارد.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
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
        title = { Text("لایسنس چند نام فرستنده") },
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
                        singleLine = true, isError = invalid, label = { Text("کد لایسنس افزونه") },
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
