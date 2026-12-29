import type { RoleGroup } from './rules';

export type GuideStep = { tab: string; title: string; text: string; todo: string[] };

type Copy = Omit<GuideStep, 'tab'>;

const family = (role: RoleGroup) => role === 'student' || role === 'parent';

function copy(tab: string, role: RoleGroup): Copy {
  const parent = role === 'parent';
  switch (tab) {
    case 'index':
      if (role === 'admin') return { title: 'Home', text: 'What needs you today, and how the campus is doing.', todo: ['If asked, set the school location while standing inside the school', 'Tap the approvals card to see what is waiting', 'Check attendance and fee totals'] };
      if (role === 'teacher') return { title: 'Home', text: 'Your classes for today.', todo: ['Check in when you are at school', 'Tap "Take attendance" to mark your class', 'Pick a day to see its schedule'] };
      if (role === 'staff') return { title: 'Home', text: 'Your day at school.', todo: ['Check in when you reach school', 'Check out when you leave'] };
      return { title: 'Home', text: parent ? "Your child's day at a glance." : 'Your day at a glance.', todo: ['See the homework due next', 'Check attendance and fees due', 'Show the student ID code when the school asks'] };
    case 'attendance':
      return family(role)
        ? { title: 'Attendance', text: 'Attendance for this academic year.', todo: ['See the attendance percentage', 'Check present, late and absent days'] }
        : { title: 'Attendance', text: 'Your own check-ins.', todo: ['Check in and out from inside the school', "Look over this month's days"] };
    case 'fees':
      return { title: 'Fees', text: 'What is owed and what is paid.', todo: ['Check the outstanding amount', 'Tap an invoice to see how to pay'] };
    case 'academics':
      return { title: 'Academics', text: 'Homework, results, quiz marks and timetable.', todo: [parent ? 'Open homework to see what is due' : 'Open homework to read it and hand it in', 'Open a result to see marks by subject', 'Pick a day on the timetable'] };
    case 'classes':
      return { title: 'Classes', text: 'Your sections, grading and leave.', todo: ['Pick a class, mark each student, then save', 'Enter marks for submitted homework', 'Send a leave request when you need one'] };
    case 'approvals':
      return { title: 'Approvals', text: 'Requests waiting for your decision.', todo: ['Read the request', 'Tap Approve or Reject, then confirm'] };
    case 'logs':
      return { title: 'Logs', text: 'Recent activity in your school.', todo: ['See who did what, and when'] };
    case 'inbox':
      return { title: 'Notices', text: 'Messages from your school.', todo: ['Filter by type', 'Tap a notice to read it all', 'Use "Mark all read" to clear the count'] };
    default:
      throw new Error(`No guide for the ${tab} tab`);
  }
}

/** One step for each tab this person can open, then their profile. */
export function guideSteps(role: RoleGroup, tabs: string[]): GuideStep[] {
  return [
    ...tabs.map((tab) => ({ tab, ...copy(tab, role) })),
    { tab: 'index', title: 'Your profile', text: 'Tap your picture at the top right of any tab.', todo: ['Check your details', 'Change your password', 'Show this guide again'] },
  ];
}
