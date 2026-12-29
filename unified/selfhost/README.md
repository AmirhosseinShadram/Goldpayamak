# Goldpayamak — VPS مستقل

همان رابط وب و همان API اندروید، بدون نیاز به حساب ChatGPT یا پنل Sites. برای شروع روی Linux VPS با ۱ vCPU و ۲GB RAM از Node.js 24، SQLite و Caddy استفاده می‌شود. داده و حساب‌ها در volume پایدار محلی ذخیره می‌شوند. یک replica از برنامه اجرا کنید؛ برای مقیاس بزرگ‌تر طراحی مجدد دیتابیس لازم است.

## نصب
از شاخه دارای پوشه unified:
```sh
cd unified/selfhost
docker compose build
docker compose up -d app
```

اگر بکاپ D1 دارید، قبل از ایجاد سوپرادمین و قبل از اتصال دامنه فایل را **خصوصی** به VPS منتقل کنید. ایمیل واقعی مدیر را جایگزین کنید. بکاپ را هرگز به GitHub اضافه نکنید.
```sh
docker compose exec -T app sh -c 'umask 077; cat > /app/state/import.json' < /secure/path/goldpayamak-d1-backup.json
docker compose exec -T app node selfhost/cli.mjs import /app/state/import.json OWNER_EMAIL
docker compose exec -T app rm /app/state/import.json
```
واردسازی فقط روی دیتابیس خالی مجاز است و شناسه مدیر قبلی را نگه می‌دارد؛ اگر مالک مبهم باشد بدون تغییر دیتابیس متوقف می‌شود. رمزهای قبلی ChatGPT قابل انتقال نیستند.

رمز اولیه مدیر (حداقل ۱۲ و حداکثر ۱۲۸ کاراکتر) را بدون ثبت در تاریخچه شل وارد کنید. همین دستور برای بازنشانی رمز مدیر نیز قابل استفاده است:
```sh
read -rsp 'Owner password: ' GP_PASSWORD; echo
printf '%s\n' "$GP_PASSWORD" | docker compose exec -T app node selfhost/cli.mjs owner OWNER_EMAIL
unset GP_PASSWORD
```
از حساب مدیر وارد پنل شوید و کاربران/نام‌های مجاز و رمز اولیه هرکدام را تعیین کنید. سوابق بر اساس شناسه کاربر جدا می‌مانند. بازنشانی رمز، نشست‌های کاربر را باطل می‌کند. مدیر حساب غیرفعال را نیز می‌تواند بازنشانی کند؛ حساب غیرفعال قادر به ورود نیست.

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
تست محلی API بررسی می‌کند: ورود، شناسه انتقال‌یافته مدیر، جداسازی داده، مجوز کاربران، درخواست جعلی، خروج. نصب واقعی Docker، DNS/TLS و گوشی باید روی VPS و دستگاه بررسی شوند.
