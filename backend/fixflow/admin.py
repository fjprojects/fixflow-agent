from django.contrib import admin

from .models import AgentRun, Approval, Complaint, EmailDelivery, ToolExecution, WorkOrder

admin.site.register(Complaint)


@admin.register(AgentRun)
class AgentRunAdmin(admin.ModelAdmin):
    list_display = ("id", "state", "complaint", "created_at", "updated_at")
    list_filter = ("state",)


admin.site.register(ToolExecution)
admin.site.register(WorkOrder)
admin.site.register(Approval)
admin.site.register(EmailDelivery)
