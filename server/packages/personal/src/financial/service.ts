import { dashboardApi } from "./services/dashboard.js";
import {
  incomeListApi,
  incomeAddApi,
  incomeUpdateApi,
  incomeDeleteApi,
} from "./services/income.js";
import {
  expenseListApi,
  expenseAddApi,
  expenseUpdateApi,
  expenseDeleteApi,
} from "./services/expense.js";
import {
  dataSourceListApi,
  dataSourceAddApi,
  dataSourceUpdateApi,
  dataSourceDeleteApi,
  dataSourceSyncApi,
} from "./services/data-source.js";

const service = {
  dashboard: dashboardApi,
  incomeList: incomeListApi,
  incomeAdd: incomeAddApi,
  incomeUpdate: incomeUpdateApi,
  incomeDelete: incomeDeleteApi,
  expenseList: expenseListApi,
  expenseAdd: expenseAddApi,
  expenseUpdate: expenseUpdateApi,
  expenseDelete: expenseDeleteApi,
  dataSourceList: dataSourceListApi,
  dataSourceAdd: dataSourceAddApi,
  dataSourceUpdate: dataSourceUpdateApi,
  dataSourceDelete: dataSourceDeleteApi,
  dataSourceSync: dataSourceSyncApi,
};

export default service;
