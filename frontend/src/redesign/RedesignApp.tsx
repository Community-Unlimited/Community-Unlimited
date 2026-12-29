/**
 * Entry point for the Responsive Mobile-First CU-OS Administrator Redesign.
 * Preserves full route compatibility with all existing admin & legacy paths.
 */

import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { AdminShell } from "./components/AdminShell";
import { ToastProvider } from "./primitives";
import { AcademyPage } from "./pages/AcademyPage";
import { AdminSettingsPage } from "./pages/AdminSettingsPage";
import { BadgesPage } from "./pages/BadgesPage";
import { CommandCentrePage } from "./pages/CommandCentrePage";
import { CommunicationsPage } from "./pages/CommunicationsPage";
import { DeploymentAssetsPage } from "./pages/DeploymentAssetsPage";
import { FeedbackAnalyticsPage } from "./pages/FeedbackAnalyticsPage";
import { FitnessWorkspacePage } from "./pages/FitnessWorkspacePage";
import { MemberProfilePage } from "./pages/MemberProfilePage";
import { MembersPage } from "./pages/MembersPage";
import { MorePage } from "./pages/MorePage";
import { ReportsPage } from "./pages/ReportsPage";
import { WorkspaceHub } from "./pages/WorkspaceHub";

export default function RedesignApp({
  onSignOut,
  onUseClassic,
}: {
  onSignOut: () => void;
  onUseClassic: () => void;
}) {
  const { search, hash } = useLocation();
  return (
    <ToastProvider>
      <AdminShell onSignOut={onSignOut} onUseClassic={onUseClassic}>
        <Routes>
          <Route path="/" element={<WorkspaceHub />} />
          <Route path="/kopinity" element={<CommandCentrePage />} />
          <Route path="/kopinity/badges" element={<BadgesPage />} />
          <Route
            path="/kopinity/ranks"
            element={<Navigate to="/kopinity/badges" replace />}
          />
          <Route
            path="/kopinity/tasks"
            element={<Navigate to="/kopinity/badges" replace />}
          />
          <Route
            path="/kopinity/members"
            element={<MembersPage defaultView="all" />}
          />
          <Route
            path="/kopinity/members/:personId"
            element={<MemberProfilePage />}
          />
          {/* Full compatibility with existing bookmarks */}
          <Route
            path="/kopinity/signups"
            element={<MembersPage defaultView="registrations" />}
          />
          <Route
            path="/kopinity/people"
            element={<MembersPage defaultView="qualifications" />}
          />
          <Route path="/kopinity/events" element={<AcademyPage />} />
          <Route path="/kopinity/events/:eventId" element={<AcademyPage />} />
          <Route
            path="/kopinity/feedback"
            element={<FeedbackAnalyticsPage />}
          />
          <Route path="/kopinity/whatsapp" element={<CommunicationsPage />} />
          <Route
            path="/kopinity/communications"
            element={<CommunicationsPage />}
          />
          <Route
            path="/kopinity/deployment"
            element={<DeploymentAssetsPage />}
          />
          <Route path="/kopinity/reports" element={<ReportsPage />} />
          <Route path="/kopinity/more" element={<MorePage onUseClassic={onUseClassic} />} />
          <Route
            path="/kopinity/admin/users"
            element={<AdminSettingsPage section="users" onUseClassic={onUseClassic} />}
          />
          <Route
            path="/kopinity/admin/audit"
            element={<AdminSettingsPage section="audit" onUseClassic={onUseClassic} />}
          />
          <Route
            path="/kopinity/admin/settings"
            element={<AdminSettingsPage section="settings" onUseClassic={onUseClassic} />}
          />
          <Route
            path="/kopinity/settings"
            element={<Navigate to={{ pathname: "/kopinity/admin/settings", search, hash }} replace />}
          />
          <Route path="/fitness" element={<FitnessWorkspacePage />} />

          {/* Legacy root route redirects */}
          <Route
            path="/signups"
            element={<Navigate to={{ pathname: "/kopinity/signups", search, hash }} replace />}
          />
          <Route
            path="/people"
            element={<Navigate to={{ pathname: "/kopinity/people", search, hash }} replace />}
          />
          <Route
            path="/events"
            element={<Navigate to={{ pathname: "/kopinity/events", search, hash }} replace />}
          />
          <Route
            path="/whatsapp"
            element={<Navigate to={{ pathname: "/kopinity/whatsapp", search, hash }} replace />}
          />
          <Route path="*" element={<Navigate to="/kopinity" replace />} />
        </Routes>
      </AdminShell>
    </ToastProvider>
  );
}
