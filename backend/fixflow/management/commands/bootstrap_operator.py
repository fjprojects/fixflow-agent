"""Create or rotate the initial staff operator from deployment secrets."""
import os

from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand, CommandError


class Command(BaseCommand):
    help = "Create/update the initial FixFlow operator using FIXFLOW_OPERATOR_* env vars."

    def handle(self, *args, **options):
        username = os.environ.get("FIXFLOW_OPERATOR_USERNAME", "").strip()
        email = os.environ.get("FIXFLOW_OPERATOR_EMAIL", "").strip().lower()
        password = os.environ.get("FIXFLOW_OPERATOR_PASSWORD", "")

        missing = [
            name for name, value in (
                ("FIXFLOW_OPERATOR_USERNAME", username),
                ("FIXFLOW_OPERATOR_EMAIL", email),
                ("FIXFLOW_OPERATOR_PASSWORD", password),
            ) if not value
        ]
        if missing:
            raise CommandError("Missing required deployment settings: " + ", ".join(missing))
        if len(password) < 16:
            raise CommandError("FIXFLOW_OPERATOR_PASSWORD must be at least 16 characters.")

        User = get_user_model()
        user, created = User.objects.get_or_create(
            username=username,
            defaults={"email": email, "is_active": True},
        )
        user.email = email
        user.is_active = True
        user.is_staff = True
        user.is_superuser = True
        user.set_password(password)
        user.save()
        action = "created" if created else "updated"
        self.stdout.write(self.style.SUCCESS(f"FixFlow operator account {action}."))
