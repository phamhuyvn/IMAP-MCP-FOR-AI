interface Copy {
  language: string;
  signIn: string;
  open: string;
  title: string;
  lead: string;
  start: string;
  how: string;
  inbox: string;
  unread: string;
  mails: { from: string; subject: string }[];
  tryIt: string;
  /** `reads` lists the sample mails the answer draws on. */
  requests: { ask: string; answer: string; reads: number[]; refused?: boolean }[];
  stamp: string;
  demoNote: string;
  stepsTitle: string;
  steps: { title: string; body: string }[];
  limitsTitle: string;
  canTitle: string;
  can: string[];
  cannotTitle: string;
  cannot: string[];
  privacy: string;
  priceTitle: string;
  price: string;
  priceBody: string;
  priceIncludes: string[];
  endTitle: string;
  endBody: string;
  source: string;
}

export const copy: Record<'vi' | 'en', Copy> = {
  vi: {
    language: 'English',
    signIn: 'Đăng nhập',
    open: 'Mở bảng điều khiển',
    title: 'AI đọc được thư của bạn. Nhưng không chạm vào được.',
    lead: 'MailGateway nối hộp mail IMAP với Claude và Codex qua MCP, chỉ để đọc. Bạn tự chạy trên máy chủ của mình.',
    start: 'Kết nối hộp mail',
    how: 'Xem ba bước',
    inbox: 'Hộp thư đến',
    unread: '3 thư chưa đọc',
    mails: [
      { from: 'Điện lực', subject: 'Hóa đơn tiền điện tháng 11, hạn 18/12' },
      { from: 'Minh Anh', subject: 'Dời họp dự án sang thứ Năm' },
      { from: 'Cửa hàng ABC', subject: 'Giảm 50% cuối năm' },
    ],
    tryIt: 'Thử yêu cầu AI',
    requests: [
      {
        ask: 'Tuần này tôi phải trả gì?',
        answer: 'Hóa đơn tiền điện tháng 11, hạn ngày 18/12. Ngoài ra Minh Anh vừa dời họp dự án sang thứ Năm.',
        reads: [0, 1],
      },
      {
        ask: 'Xóa thư quảng cáo đi',
        answer: 'Tôi không xóa được. MailGateway không có công cụ xóa hay di chuyển thư.',
        reads: [],
        refused: true,
      },
      {
        ask: 'Trả lời Minh Anh giúp tôi',
        answer: 'Tôi soạn được nội dung để bạn chép, nhưng không gửi được. MailGateway không kết nối SMTP.',
        reads: [1],
        refused: true,
      },
    ],
    stamp: 'Không có công cụ này',
    demoNote: 'Minh họa bằng thư mẫu. Đọc xong, thư vẫn ở trạng thái chưa đọc.',
    stepsTitle: 'Từ hộp mail đến câu hỏi đầu tiên',
    steps: [
      { title: 'Thêm hộp mail', body: 'Nhập máy chủ IMAP, tên đăng nhập và mật khẩu ứng dụng, rồi bấm kiểm tra kết nối.' },
      { title: 'Cho phép ứng dụng AI', body: 'Claude app đăng nhập và xin phép ngay trên trình duyệt. Claude Code và Codex dùng token tạo bằng một nút.' },
      { title: 'Cài và hỏi', body: 'Dán một lệnh vào terminal, hoặc thêm connector trong Claude. Trang web báo khi đã kết nối.' },
    ],
    limitsTitle: 'Quyền của AI dừng ở đâu',
    canTitle: 'Làm được',
    can: ['Liệt kê thư mục được phép', 'Tìm thư theo người gửi, tiêu đề, ngày', 'Đọc nội dung và chuỗi hội thoại', 'Đọc tệp đính kèm có chữ'],
    cannotTitle: 'Không làm được',
    cannot: ['Gửi hoặc trả lời thư', 'Xóa, di chuyển, sửa thư', 'Đánh dấu đã đọc', 'Xem hộp mail của người dùng khác'],
    privacy:
      'Mật khẩu IMAP được mã hóa AES-256-GCM, token chỉ lưu dạng băm, và thư không được đồng bộ về máy chủ. Nội dung AI đọc vẫn đi vào dịch vụ AI bạn chọn, nên chỉ cấp những hộp mail thật sự cần.',
    priceTitle: 'Giá',
    price: 'Miễn phí',
    priceBody: 'Bạn tự chạy trên máy chủ của mình. Chi phí duy nhất là máy chủ đó, và gói dịch vụ AI bạn đang dùng.',
    priceIncludes: [
      'Không giới hạn số người dùng, hộp mail hay token theo gói',
      'Đủ mọi công cụ tìm kiếm, thống kê và trích xuất',
      'Không cần dịch vụ trả phí nào để chạy',
    ],
    endTitle: 'Đã có tài khoản?',
    endBody: 'Tài khoản do quản trị viên của máy chủ này mời. Không có đăng ký công khai.',
    source: 'Mã nguồn',
  },
  en: {
    language: 'Tiếng Việt',
    signIn: 'Sign in',
    open: 'Open the app',
    title: 'Your AI can read your mail. It cannot touch it.',
    lead: 'MailGateway connects an IMAP mailbox to Claude and Codex over MCP, for reading only. You run it on your own server.',
    start: 'Connect a mailbox',
    how: 'See the three steps',
    inbox: 'Inbox',
    unread: '3 unread',
    mails: [
      { from: 'Power company', subject: 'November electricity bill, due 18 Dec' },
      { from: 'Minh Anh', subject: 'Project meeting moved to Thursday' },
      { from: 'ABC Store', subject: 'Year-end sale, 50% off' },
    ],
    tryIt: 'Try asking the AI',
    requests: [
      {
        ask: 'What do I have to pay this week?',
        answer: 'The November electricity bill, due 18 December. Also, Minh Anh moved the project meeting to Thursday.',
        reads: [0, 1],
      },
      {
        ask: 'Delete the advertising',
        answer: 'I cannot. MailGateway has no tool that deletes or moves mail.',
        reads: [],
        refused: true,
      },
      {
        ask: 'Reply to Minh Anh for me',
        answer: 'I can draft text for you to copy, but I cannot send it. MailGateway has no SMTP connection.',
        reads: [1],
        refused: true,
      },
    ],
    stamp: 'No such tool',
    demoNote: 'Illustration with sample mail. After reading, the messages are still unread.',
    stepsTitle: 'From mailbox to first question',
    steps: [
      { title: 'Add a mailbox', body: 'Enter the IMAP server, username and app password, then test the connection.' },
      { title: 'Allow the AI app', body: 'Claude app signs in and asks for permission in the browser. Claude Code and Codex use a token made with one button.' },
      { title: 'Install and ask', body: 'Paste one command into a terminal, or add a connector in Claude. The web page tells you when it is connected.' },
    ],
    limitsTitle: 'Where the AI’s access stops',
    canTitle: 'It can',
    can: ['List the folders you allow', 'Search by sender, subject and date', 'Read messages and threads', 'Read text from attachments'],
    cannotTitle: 'It cannot',
    cannot: ['Send or reply', 'Delete, move or edit mail', 'Mark anything as read', 'See another user’s mailbox'],
    privacy:
      'IMAP passwords are encrypted with AES-256-GCM, tokens are stored only as hashes, and mail is not synced to the server. What the AI reads still goes to the AI service you choose, so grant only the mailboxes you need.',
    priceTitle: 'Pricing',
    price: 'Free',
    priceBody: 'You run it on your own server. The only costs are that server and the AI service you already use.',
    priceIncludes: [
      'No plan limits on users, mailboxes or tokens',
      'Every search, statistics and extraction tool',
      'No paid service is needed to run it',
    ],
    endTitle: 'Have an account?',
    endBody: 'Accounts are invitations from the administrator of this server. There is no public sign-up.',
    source: 'Source code',
  },
};
