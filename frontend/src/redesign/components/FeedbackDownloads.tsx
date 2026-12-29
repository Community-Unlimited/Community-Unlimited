import { useMutation } from "@tanstack/react-query";
import type { FeedbackQueueItem } from "../../api/types";
import { OpsIcon } from "../icons";
import { OpsButton } from "../primitives";
import { csvCell, formatSgtDateTime, toSgtDateKey, triggerCsvDownload, useToast } from "../utils";

const headers = [
  "Priority Rank",
  "Member ID",
  "Preferred Name",
  "Module",
  "Session",
  "Opted In",
  "WhatsApp Consent",
  "More Kopi Interest",
  "Volunteer Interest",
  "Satisfaction",
  "Confidence",
  "Improvement",
  "Other Feedback",
  "QA/Test",
  "Submitted (SGT)",
];

function feedbackRow(item: FeedbackQueueItem) {
  return [
    item.priority_rank,
    item.member_code,
    item.preferred_name,
    item.module_code,
    item.event_title ?? "Session unknown",
    item.keen_to_be_contacted ? "Yes" : "No",
    item.whatsapp_consent ? "Yes" : "No",
    item.wants_more_kopi,
    item.wants_to_volunteer,
    item.session_enjoyment,
    item.brewing_confidence ?? "",
    item.improvement_priority ?? "",
    item.comments ?? "",
    item.is_test ? "Yes" : "No",
    formatSgtDateTime(item.submitted_at),
  ];
}

export function FeedbackDownloads({
  items,
  report = false,
}: {
  items: FeedbackQueueItem[];
  report?: boolean;
}) {
  const { announce } = useToast();
  const download = useMutation({
    mutationFn: async (format: "csv" | "xlsx") => {
      const date = toSgtDateKey(new Date().toISOString());
      const filename = `kopinity-feedback${report ? "-report" : ""}-${date}.${format}`;
      const rows = items.map(feedbackRow);
      if (format === "csv") {
        triggerCsvDownload(filename, [headers, ...rows].map((row) => row.map(csvCell).join(",")));
      } else {
        const { default: writeExcelFile } = await import("write-excel-file/browser");
        const headerRow = headers.map((value) => ({ value, fontWeight: "bold" as const }));
        await writeExcelFile([headerRow, ...rows], {
          sheet: "Feedback",
          stickyRowsCount: 1,
          columns: headers.map((header, index) => ({
            width:
              index === 12
                ? 36
                : index === 2 || index === 4
                  ? 28
                  : Math.max(14, header.length + 3),
          })),
        }).toFile(filename);
      }
      return rows.length;
    },
    onSuccess: (count) => announce(`Prepared ${count} feedback row${count === 1 ? "" : "s"} for download.`),
    onError: () => announce("The feedback download could not be prepared. Try again.", "danger"),
  });
  const disabled = items.length === 0 || download.isPending;

  return (
    <div className="flex flex-wrap gap-2">
      <OpsButton variant="secondary" disabled={disabled} onClick={() => download.mutate("csv")}>
        <OpsIcon name="download" className="size-4" />
        {report ? "Download Feedback CSV" : "Export CSV"}
      </OpsButton>
      <OpsButton disabled={disabled} onClick={() => download.mutate("xlsx")}>
        <OpsIcon name="download" className="size-4" />
        {report ? "Download Feedback Excel" : "Export Excel"}
      </OpsButton>
    </div>
  );
}
