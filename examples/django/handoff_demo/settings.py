import secrets

SECRET_KEY = secrets.token_urlsafe(48)
DEBUG = False
INSTALLED_APPS = ['django.contrib.auth','django.contrib.contenttypes','handoff_demo']
DATABASES = {'default': {'ENGINE':'django.db.backends.sqlite3','NAME':':memory:'}}
DEFAULT_AUTO_FIELD = 'django.db.models.BigAutoField'
MIGRATION_MODULES = {'handoff_demo':None}
