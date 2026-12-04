import { downloadExcelWorkbook } from './downloadExcel';

const formatDate = () => new Date().toISOString().split('T')[0];

const BORDER = {
  top: { style: 'thin', color: { argb: 'FFA8D5B5' } },
  left: { style: 'thin', color: { argb: 'FFA8D5B5' } },
  bottom: { style: 'thin', color: { argb: 'FFA8D5B5' } },
  right: { style: 'thin', color: { argb: 'FFA8D5B5' } },
};

export async function exportToExcel({
  rows,
  headers,
  keys,
  filename = 'export',
  sheetName = 'Sheet1',
}) {
  const { default: ExcelJS } = await import('exceljs');
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet(sheetName);
  worksheet.columns = headers.map((header, index) => {
    const maxLength = rows.reduce((max, row) => {
      const value = row[keys[index]];
      const text = Array.isArray(value) ? value.join(', ') : String(value ?? '');
      return Math.max(max, text.length);
    }, 0);
    return {
      header,
      key: `column${index}`,
      width: Math.min(Math.max(header.length + 2, maxLength + 2), 42),
    };
  });

  const headerRow = worksheet.getRow(1);
  headerRow.height = 22;
  headerRow.eachCell({ includeEmpty: true }, (cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1A7A4A' } };
    cell.font = { bold: true, size: 11, color: { argb: 'FFFFFFFF' } };
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
    cell.border = BORDER;
  });

  rows.forEach((row, rowIndex) => {
    const values = keys.map((key) => {
      const value = row[key];
      return Array.isArray(value) ? value.join(', ') : value ?? '';
    });
    const worksheetRow = worksheet.addRow(values);
    worksheetRow.height = 18;
    worksheetRow.eachCell({ includeEmpty: true }, (cell) => {
      cell.fill = rowIndex % 2 === 0
        ? { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } }
        : { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8F5EE' } };
      cell.alignment = { vertical: 'middle' };
      cell.border = BORDER;
    });
  });

  await downloadExcelWorkbook(workbook, `${filename}.xlsx`);
}

export const exportTeachersExcel = (teachers) =>
  exportToExcel({
    rows: teachers,
    headers: ['Teacher ID', 'Full Name', 'Gender', 'Date of Birth', 'Phone', 'Email',
      'Qualification', 'Position', 'Type', 'Department', 'School', 'Salary (ETB)',
      'Experience (yrs)', 'Joining Date', 'Status'],
    keys: ['tid', 'name', 'gender', 'dob', 'phone', 'email', 'qualification',
      'position', 'type', 'department_name', 'school_name', 'salary', 'experience',
      'joining', 'status'],
    filename: `Teachers_Export_${formatDate()}`,
    sheetName: 'Teachers',
  });

export const exportStaffExcel = (staff) =>
  exportToExcel({
    rows: staff,
    headers: ['Staff ID', 'Full Name', 'Gender', 'Phone', 'Email', 'Position',
      'Department', 'School', 'Salary (ETB)', 'Joining Date', 'Status'],
    keys: ['sid', 'name', 'gender', 'phone', 'email', 'position',
      'department_name', 'school_name', 'salary', 'joining', 'status'],
    filename: `Staff_Export_${formatDate()}`,
    sheetName: 'Staff',
  });
