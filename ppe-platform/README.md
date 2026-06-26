Models_Test
https://www.mediafire.com/file/iz1qdvhs9fyb4dj/models_and_test.zip/file

# 🦺 PPE Platform

منصة مراقبة معدات الحماية الشخصية (PPE) باستخدام YOLO والذكاء الاصطناعي.

---

## 📁 هيكل المشروع

```
ppe-platform/
├── backend/                  # FastAPI backend
│   ├── app/
│   │   ├── api/routes/       # API endpoints
│   │   ├── db/               # Database models & session
│   │   ├── services/         # Business logic
│   │   └── main.py           # Entry point
│   ├── templates/            # HTML/CSS/JS frontend files
│   ├── static/snapshots/     # Snapshots from camera
│   ├── uploads/              # Uploaded model files & tracker config
│   ├── .env                  # ← أنت محتاج تعمل الملف ده (اتبع الخطوات تحت)
│   └── requirements.txt      # Python dependencies
├── ml/
│   └── src/
│       └── run_yolo_send.py  # YOLO detection script
└── ppe.db                    # SQLite database (بيتعمل تلقائي)
```

---

## ⚙️ متطلبات التشغيل

- **Python 3.11** (مُختبر عليه)
- **pip**
- GPU مع CUDA (اختياري — بيشتغل على CPU كمان)

---

## 🚀 خطوات تشغيل المشروع على جهاز جديد

### 1. استنسخ أو انقل المشروع

ضع المجلد `ppe-platform` في أي مكان على جهازك.

### 2. أنشئ بيئة افتراضية (مُستحسن)

```bash
cd ppe-platform/backend
python -m venv venv
```

**تفعيل البيئة:**
- Windows: `venv\Scripts\activate`
- Linux/Mac: `source venv/bin/activate`

### 3. ثبّت المكتبات

```bash
pip install -r requirements.txt
```

> ⚠️ لو عندك GPU وعايز تستخدمه، تأكد إن PyTorch مثبت بنسخة CUDA المناسبة لجهازك من [pytorch.org](https://pytorch.org/get-started/locally/)

### 4. اعمل ملف `.env`

انسخ ملف `.env.example` وسمّيه `.env`:

```bash
# Windows
copy .env.example .env

# Linux/Mac
cp .env.example .env
```

ثم افتح `.env` وعدّل القيم:

```env
TELEGRAM_BOT_TOKEN=your_bot_token   # من BotFather على Telegram
TELEGRAM_CHAT_ID=your_chat_id       # رقم الـ Chat
ML_DEVICE=0                          # 0 = GPU | cpu = بدون GPU
```

> لو مش بتستخدم Telegram، سيّب القيم كما هي.

### 5. شغّل الـ Backend

```bash
cd ppe-platform/backend
uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

افتح المتصفح: **http://localhost:8000**

---

## 🎥 تشغيل نموذج YOLO (الكاميرا)

من مجلد `ml/src`:

```bash
python run_yolo_send.py \
  --models path/to/model.pt \
  --trackers ../../backend/uploads/tracker.yaml \
  --labels "PPE" \
  --violations-list "NO-Hardhat,NO-Vest" \
  --source 0 \
  --conf 0.4
```

**المعاملات الأساسية:**

| معامل | الوصف | مثال |
|-------|-------|-------|
| `--models` | مسار ملف الـ YOLO model | `model.pt` |
| `--trackers` | ملف الـ tracker | `tracker.yaml` |
| `--source` | مصدر الفيديو (0 = كاميرا) | `0` أو `rtsp://...` |
| `--conf` | نسبة الثقة | `0.4` |
| `--labels` | اسم النموذج للعرض | `PPE` |
| `--violations-list` | الكلاسات اللي تُعتبر مخالفة | `NO-Hardhat,NO-Vest` |
| `--api` | عنوان الـ backend | `http://127.0.0.1:8000` |

---

## 🗄️ قاعدة البيانات

المشروع بيستخدم **SQLite** — الملف `ppe.db` بيتعمل تلقائياً في أول تشغيل جوه مجلد `ppe-platform/`.

---

## 📦 المكتبات المستخدمة

| مكتبة | الاستخدام |
|-------|-----------|
| `fastapi` | Web framework |
| `uvicorn` | ASGI server |
| `SQLAlchemy` | ORM / قاعدة البيانات |
| `Jinja2` | HTML templates |
| `python-dotenv` | قراءة ملف `.env` |
| `httpx` | HTTP client async |
| `requests` | HTTP client sync |
| `python-multipart` | رفع الملفات |
| `ultralytics` | YOLO detection |
| `opencv-python` | معالجة الصور والفيديو |
| `lap` | تتبع الأشخاص (YOLO tracker) |

---

## ❓ مشاكل شائعة

**المشروع مش بيشوف الـ .env:**
- تأكد إن ملف `.env` موجود جوه مجلد `backend/` مش برا

**خطأ في GPU:**
- غيّر `ML_DEVICE=cpu` في ملف `.env`

**مكتبة `lap` مش بتتثبت:**
```bash
pip install lap --pre
```
أو
```bash
pip install lapx
```
