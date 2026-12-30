# Goldpayamak — VPS مستقل

همان رابط وب و همان API اندروید، بدون نیاز به حساب ChatGPT یا پنل Sites. برای شروع روی Linux VPS با ۱ vCPU و ۲GB RAM از Node.js 24، SQLite و Caddy استفاده می‌شود. داده و حساب‌ها در volume پایدار محلی ذخیره می‌شوند. یک replica از برنامه اجرا کنید؛ برای مقیاس بزرگ‌تر طراحی مجدد دیتابیس لازم است.

## نصب
از شاخه دارای پوشه unified:
```sh
cd unified/selfhost
docker compose build
docker compose up -d app
```

## ساخت یا بازنشانی رمز سوپرادمین

از مسیر `unified/selfhost`، شماره موبایل واقعی مدیر را جایگزین کنید. رمز را در اعلان مخفی وارد کنید:

```sh
read -r -s -p 'Owner password: ' gp_owner_password
printf '\n'
printf '%s\n' "$gp_owner_password" | docker compose exec -T app node selfhost/cli.mjs owner '09123456789'
unset gp_owner_password
```

اگر مدیر وجود دارد، برای بازنشانی رمز همان شماره ثبت‌شده را وارد کنید. سوپرادمین از پنل، شماره، رمز اولیه، نام‌های مجاز و وضعیت کاربران را تنظیم می‌کند. تغییر شماره یا رمز کاربر، نشست‌های قبلی او را باطل می‌کند. حساب غیرفعال قادر به ورود نیست.

## به‌روزرسانی نصب قبلی به ورود با موبایل

اگر نصب قبلی حساب دارد، روی سرور یک فایل خصوصی برای نگاشت شماره‌ها بسازید. `owner` شماره سوپرادمین فعلی است. در `users` برای هر حساب عادی، ایمیل قبلی را به شماره همان حساب نگاشت کنید. برای هر نفر شماره متفاوت لازم است. اگر مدیر قبلی وجود ندارد، کلید `owner` را حذف کنید. اگر هیچ حسابی وجود ندارد، فایل لازم نیست.

```json
{
  "owner": "09123456789",
  "users": {
    "member@example.com": "09121234567"
  }
}
```

از شل سرور و مسیر `unified/selfhost` فایل خصوصی را به فضای پایدار برنامه منتقل کنید:

```sh
docker compose exec -T app sh -c 'umask 077; cat > /app/state/phone-migration.json' < /secure/path/phone-migration.json
```

فایل را به GitHub اضافه نکنید. قبل از اولین استقرار این تغییر، در ریشه مخزن با `git pull --ff-only` نسخه جدید اسکریپت را دریافت کنید. سپس اسکریپت را اجرا کنید:

```sh
bash /opt/Goldpayamak/unified/selfhost/deploy.sh
```

اسکریپت ابتدا نگاشت را بدون تغییر دیتابیس بررسی می‌کند و بکاپ می‌گیرد. برنامه جدید هنگام شروع، ساختار حساب‌ها و رمزها را در یک تراکنش منتقل می‌کند و شناسه‌ها، سوابق و تنظیمات را حفظ می‌کند. کاربران بعد از مهاجرت با شماره و رمز قبلی دوباره وارد می‌شوند. پس از تأیید ورود و مشاهده سوابق با نسخه جدید، نسخه داخل فضای برنامه را پاک کنید:

```sh
docker compose exec -T app rm -- /app/state/phone-migration.json
```

## واردسازی بکاپ قدیمی D1

اگر قرار است بکاپ D1 را وارد کنید، قبل از ساخت دستی مدیر و قبل از اتصال دامنه، بکاپ و فایل نگاشت شماره را خصوصی به سرور منتقل کنید. برای این مسیر، `owner` و شماره همه حساب‌های بکاپ را وارد کنید.

```sh
docker compose exec -T app sh -c 'umask 077; cat > /app/state/import.json' < /secure/path/goldpayamak-d1-backup.json
docker compose exec -T app sh -c 'umask 077; cat > /app/state/import-phones.json' < /secure/path/phone-migration.json
docker compose exec -T app node selfhost/cli.mjs import /app/state/import.json /app/state/import-phones.json
docker compose exec -T app rm -- /app/state/import.json /app/state/import-phones.json
```

واردسازی به دیتابیس خالی نیاز دارد. اگر مالک بکاپ قابل تشخیص باشد، شناسه قبلی او حفظ می‌شود. پس از واردسازی با شماره نگاشت‌شده برای مدیر رمز تنظیم کنید و از پنل برای کاربران رمز اولیه بسازید.

برای HTTPS عمومی، رکورد A دامنه goldpayamakbot.ir را به IPv4 سرور جدید تغییر دهید، AAAA قدیمی را اصلاح یا حذف کنید، پورت‌های TCP 80 و 443 را باز کنید و سپس:
```sh
docker compose up -d caddy
docker compose logs --tail=50 caddy
```
Caddy گواهی TLS می‌گیرد. اگر DNS هنوز از مسیر قبلی عبور کند یا پورت‌ها بسته باشند، گرفتن گواهی ناموفق خواهد بود. تنظیمات DNS واقعی را فقط پس از آماده‌شدن سرور تغییر دهید.

برنامه اندروید موجود به همین نام دامنه HTTPS وصل است؛ اگر origin تغییر نکند، تغییر سرور نیازمند تغییر APK نیست. مرورگر/iPhone محدودیت SMS سیستم‌عامل دارد و Android به مجوز SMS و آزمون واقعی سیم‌کارت نیاز دارد. APK پیش‌نمایش، امضای تست و application ID متفاوت دارد؛ APK نسخه 1.10.47 را قبل از خروجی داده‌های محلی حذف نکنید.

## بکاپ و نگهداری
```sh
docker compose exec -T app node selfhost/cli.mjs backup /app/state/backup-YYYY-MM-DD.sqlite
docker compose cp app:/app/state/backup-YYYY-MM-DD.sqlite ./backup-YYYY-MM-DD.sqlite
chmod 600 ./backup-YYYY-MM-DD.sqlite
```
فایل بکاپ شامل اطلاعات خصوصی و هش رمز است؛ خارج از سرور، رمزگذاری‌شده نگه دارید. قبل از پاک کردن volume یا بازگردانی از آن نسخه بگیرید. برای restore فایل SQLite، سرویس app را متوقف و فایل را با مالک node در volume جایگزین کنید؛ فایل‌های WAL/SHM را تنها بعد از توقف صحیح و تهیه بکاپ حذف کنید. بازیابی را روی نمونه آزمایشی تست کنید.

## تست
```sh
node selfhost/build.mjs # from unified/
node selfhost/test.mjs
```
تست محلی مهاجرت و API، حفظ شناسه‌ها و سوابق، حفظ رمز هنگام مهاجرت SQLite، رد نگاشت ناقص و تکراری، ورود با موبایل، مدیریت حساب و جداسازی داده‌ها را بررسی می‌کند. نصب واقعی Docker، DNS/TLS و گوشی باید روی VPS و دستگاه بررسی شوند.
