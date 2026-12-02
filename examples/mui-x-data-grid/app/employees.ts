export const departments = ['Engineering', 'Sales', 'Marketing', 'Finance', 'Operations'];
const countries = ['Germany', 'France', 'Portugal', 'Canada', 'Japan'];
const titles = ['Engineer', 'Manager', 'Analyst', 'Director', 'Specialist'];
const names = ['Alex', 'Sam', 'Jordan', 'Morgan', 'Taylor', 'Casey', 'Robin'];

export const employees = Array.from({ length: 500 }, (_, index) => ({
  id: index + 1,
  name: `${names[index % names.length]} Employee ${index + 1}`,
  department: departments[index % departments.length],
  title: titles[Math.floor(index / 5) % titles.length],
  country: countries[index % countries.length],
  salary: 55_000 + ((index * 7919) % 150_000),
  startDate: new Date(Date.UTC(2015 + (index % 11), index % 12, 1 + (index % 28))),
  remote: index % 3 !== 0,
  rating: 1 + (index % 5),
}));
