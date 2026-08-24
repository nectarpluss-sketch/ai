#====================================================================================================
# START - Testing Protocol - DO NOT EDIT OR REMOVE THIS SECTION
#====================================================================================================

# THIS SECTION CONTAINS CRITICAL TESTING INSTRUCTIONS FOR BOTH AGENTS
# BOTH MAIN_AGENT AND TESTING_AGENT MUST PRESERVE THIS ENTIRE BLOCK

# Communication Protocol:
# If the `testing_agent` is available, main agent should delegate all testing tasks to it.
#
# You have access to a file called `test_result.md`. This file contains the complete testing state
# and history, and is the primary means of communication between main and the testing agent.
#
# Main and testing agents must follow this exact format to maintain testing data. 
# The testing data must be entered in yaml format Below is the data structure:
# 
## user_problem_statement: {problem_statement}
## backend:
##   - task: "Task name"
##     implemented: true
##     working: true  # or false or "NA"
##     file: "file_path.py"
##     stuck_count: 0
##     priority: "high"  # or "medium" or "low"
##     needs_retesting: false
##     status_history:
##         -working: true  # or false or "NA"
##         -agent: "main"  # or "testing" or "user"
##         -comment: "Detailed comment about status"
##
## frontend:
##   - task: "Task name"
##     implemented: true
##     working: true  # or false or "NA"
##     file: "file_path.js"
##     stuck_count: 0
##     priority: "high"  # or "medium" or "low"
##     needs_retesting: false
##     status_history:
##         -working: true  # or false or "NA"
##         -agent: "main"  # or "testing" or "user"
##         -comment: "Detailed comment about status"
##
## metadata:
##   created_by: "main_agent"
##   version: "1.0"
##   test_sequence: 0
##   run_ui: false
##
## test_plan:
##   current_focus:
##     - "Task name 1"
##     - "Task name 2"
##   stuck_tasks:
##     - "Task name with persistent issues"
##   test_all: false
##   test_priority: "high_first"  # or "sequential" or "stuck_first"
##
## agent_communication:
##     -agent: "main"  # or "testing" or "user"
##     -message: "Communication message between agents"

# Protocol Guidelines for Main agent
#
# 1. Update Test Result File Before Testing:
#    - Main agent must always update the `test_result.md` file before calling the testing agent
#    - Add implementation details to the status_history
#    - Set `needs_retesting` to true for tasks that need testing
#    - Update the `test_plan` section to guide testing priorities
#    - Add a message to `agent_communication` explaining what you've done
#
# 2. Incorporate User Feedback:
#    - When a user provides feedback that something is or isn't working, add this information to the relevant task's status_history
#    - Update the working status based on user feedback
#    - If a user reports an issue with a task that was marked as working, increment the stuck_count
#    - Whenever user reports issue in the app, if we have testing agent and task_result.md file so find the appropriate task for that and append in status_history of that task to contain the user concern and problem as well 
#
# 3. Track Stuck Tasks:
#    - Monitor which tasks have high stuck_count values or where you are fixing same issue again and again, analyze that when you read task_result.md
#    - For persistent issues, use websearch tool to find solutions
#    - Pay special attention to tasks in the stuck_tasks list
#    - When you fix an issue with a stuck task, don't reset the stuck_count until the testing agent confirms it's working
#
# 4. Provide Context to Testing Agent:
#    - When calling the testing agent, provide clear instructions about:
#      - Which tasks need testing (reference the test_plan)
#      - Any authentication details or configuration needed
#      - Specific test scenarios to focus on
#      - Any known issues or edge cases to verify
#
# 5. Call the testing agent with specific instructions referring to test_result.md
#
# IMPORTANT: Main agent must ALWAYS update test_result.md BEFORE calling the testing agent, as it relies on this file to understand what to test next.

#====================================================================================================
# END - Testing Protocol - DO NOT EDIT OR REMOVE THIS SECTION
#====================================================================================================



#====================================================================================================
# Testing Data - Main Agent and testing sub agent both should log testing data below this section
#====================================================================================================

user_problem_statement: |
  Iteration 6 — Manual Subscription System (PRO/PREMIUM) frontend + Upgrade UX polish.
  Backend was already implemented in the previous session. This iteration wires up:
    1. /upgrade route — plan catalog (PRO $10/4000 credits, PREMIUM $18/8000 credits)
       + dynamic images/videos remaining count + insufficient-credit context banner.
    2. /subscribe route — in-app request form (name, WhatsApp, notes) that hits
       POST /api/subscriptions/request. Shows admin-configured payment instructions
       + a WhatsApp deep-link. Success screen after submit.
    3. Admin dashboard: new "طلبات الاشتراك" tab with pending badge (polls every 30s),
       Pending/Approved/Rejected filters, ✅ approve / ❌ reject flows.
       new "إعدادات الدفع" tab so Admin can edit whatsapp/instructions/transfer details.
    4. video.tsx: "تكلفة هذا الفيديو: X · يمكنك إنشاء ≈ Y فيديو" dynamic hint
       + inline "ترقية" button when balance is insufficient (deep-links to /upgrade).
       + Prompt library modal now has category filter chips (all/cinematic/cartoon/ads/general)
       and a save-category picker; save/list already backed by /api/prompts?category=.
    5. images.tsx: 3-in-1 rewrite (search / T2I / I2I). Independent 🔎 search panel on top,
       + Add reference image button that switches the generator to /api/images/edit (I2I)
       when an image is attached, dynamic cost hint, upgrade CTA when balance insufficient.
    6. library.tsx: subtle "ترقية" button in the account card next to Admin/Logout.
    7. Backend fix: repaired _user_public() indentation break that had crashed the server
       on startup, and made the /admin/subscription-requests?status= alias explicit.

  CRITICAL BILLING RULE preserved:
    Credits are added ONLY server-side, and ONLY when Admin clicks approve. The frontend
    never grants credits and never bypasses /api/media/estimate + /api/pricing.

  CRITICAL DESIGN RULE preserved:
    No colors, fonts, radii, spacing or brand gradient were changed. All new UI reuses
    the existing COLORS / FONTS / RADIUS / BRAND_GRADIENT tokens from src/theme/colors.ts
    and matches the panel/card conventions of the existing screens.

backend:
  - task: "Subscription plans + request + admin approve/reject"
    implemented: true
    working: true
    file: "backend/server.py"
    stuck_count: 0
    priority: "high"
    needs_retesting: true
    status_history:
      - working: true
        agent: "main"
        comment: |
          /api/plans, /api/payment-settings, /api/subscriptions/request,
          /api/subscriptions/my, /api/admin/subscription-requests[/approve|/reject],
          /api/admin/plans, /api/admin/payment-settings all present. Seeded PRO/PREMIUM
          plans + payment settings on startup if empty. Fixed indentation bug
          (_user_public split) and added Query import for `status` alias.

  - task: "Existing generation billing safety (double-billing prevention)"
    implemented: true
    working: true
    file: "backend/server.py, backend/wavespeed.py, backend/media_pipeline.py"
    stuck_count: 0
    priority: "high"
    needs_retesting: true
    status_history:
      - working: true
        agent: "main"
        comment: |
          No changes to reservation/commit/refund path. Regression must confirm the
          6/6 billing safety tests still pass after the subscription work.

frontend:
  - task: "Upgrade screen (/upgrade)"
    implemented: true
    working: "NA"
    file: "frontend/app/upgrade.tsx"
    stuck_count: 0
    priority: "high"
    needs_retesting: true
    status_history:
      - working: "NA"
        agent: "main"
        comment: |
          Loads /api/plans + /api/subscriptions/my. Renders PRO/PREMIUM cards with
          credits, ~images (credits/5), ~videos (credits/100) metrics. Pending request
          card shown when applicable. "طلب اشتراك" navigates to /subscribe?code=.

  - task: "Subscription request form (/subscribe)"
    implemented: true
    working: "NA"
    file: "frontend/app/subscribe.tsx"
    stuck_count: 0
    priority: "high"
    needs_retesting: true
    status_history:
      - working: "NA"
        agent: "main"
        comment: |
          Loads /api/plans + /api/payment-settings. Sends POST /api/subscriptions/request
          with plan_code, name, whatsapp, notes. Success card + WhatsApp deep link.

  - task: "Admin: Subscription Requests tab + Payment Settings tab"
    implemented: true
    working: "NA"
    file: "frontend/app/admin.tsx"
    stuck_count: 0
    priority: "high"
    needs_retesting: true
    status_history:
      - working: "NA"
        agent: "main"
        comment: |
          New tabs: "طلبات الاشتراك" (with pending count badge) and "إعدادات الدفع".
          Pending/Approved/Rejected filter. Approve/Reject flows call
          /api/admin/subscription-requests/{id}/(approve|reject). Payments tab
          patches /api/admin/payment-settings.

  - task: "Video: dynamic remaining + upgrade CTA + prompt categories"
    implemented: true
    working: "NA"
    file: "frontend/app/video.tsx"
    stuck_count: 0
    priority: "high"
    needs_retesting: true
    status_history:
      - working: "NA"
        agent: "main"
        comment: |
          Estimate box now shows "يمكنك إنشاء ≈ N فيديو". Insufficient banner has
          a "ترقية" inline button that pushes /upgrade with needed+reason params.
          Prompt library modal has category filters + save-category picker.

  - task: "Images: 3-in-1 search + T2I + I2I + upgrade CTA"
    implemented: true
    working: "NA"
    file: "frontend/app/images.tsx"
    stuck_count: 0
    priority: "high"
    needs_retesting: true
    status_history:
      - working: "NA"
        agent: "main"
        comment: |
          Independent search box on top (POST /api/images/search), grid preview + modal.
          Generator: if reference image attached (+ add image) uses /api/images/edit
          (Image-to-Image) — otherwise /api/images/generate. Dynamic cost + remaining
          count. Insufficient banner with upgrade CTA to /upgrade.

  - task: "Library: subtle Upgrade button next to Admin/Logout"
    implemented: true
    working: "NA"
    file: "frontend/app/library.tsx"
    stuck_count: 0
    priority: "medium"
    needs_retesting: true
    status_history:
      - working: "NA"
        agent: "main"
        comment: "Added testID open-upgrade that pushes /upgrade."

metadata:
  created_by: "main_agent"
  version: "1.1"
  test_sequence: 6
  run_ui: true

test_plan:
  current_focus:
    - "Subscription plans + request + admin approve/reject"
    - "Upgrade screen (/upgrade)"
    - "Subscription request form (/subscribe)"
    - "Admin: Subscription Requests tab + Payment Settings tab"
    - "Video: dynamic remaining + upgrade CTA + prompt categories"
    - "Images: 3-in-1 search + T2I + I2I + upgrade CTA"
  stuck_tasks: []
  test_all: false
  test_priority: "high_first"

agent_communication:
  - agent: "main"
    message: |
      Backend was broken (indentation error in _user_public) — repaired and confirmed
      /api/plans returns the seeded PRO/PREMIUM plans. All subscription endpoints exist.
      Frontend now implements the full manual-subscription flow end-to-end while
      preserving the existing UI (no color/font/layout changes). Please regression-test
      all critical backend flows and validate the new frontend screens end-to-end.

      Testing focus:
        (a) POST /api/subscriptions/request as regular user → creates pending request.
        (b) POST /api/admin/subscription-requests/{id}/approve as admin → user credits
            grow by plan.credits, subscription status becomes "approved".
        (c) POST /api/admin/subscription-requests/{id}/reject → status "rejected",
            credits unchanged.
        (d) Rate-limit: two pending requests for the same user should return 409.
        (e) /api/plans and /api/payment-settings should be reachable by any auth user.
        (f) Existing billing safety tests must all still pass (no regression).
        (g) Frontend: /upgrade renders PRO/PREMIUM, request button routes to /subscribe,
            form submission returns a success screen with "تم إرسال طلبك بنجاح".
        (h) Frontend admin: new "طلبات الاشتراك" tab shows pending items, approve
            increases user credits (visible via re-login), reject changes status only.
        (i) Frontend images: search bar returns real image URLs; reference image toggles
            the Text-to-Image → Image-to-Image mode; dynamic cost text visible.
