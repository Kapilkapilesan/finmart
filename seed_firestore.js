require('dotenv').config();
const db = require('./src/config/db');
const admin = require('./src/config/firebase');
const {
    USER_IDS,
    BRANCH_IDS,
    SUPPLIER_IDS,
    CATEGORY_IDS,
    PRODUCT_IDS,
    TASK_IDS,
    TICKET_IDS,
    FORM_IDS,
    LICENSE_IDS,
} = require('./scripts/seed_config.dev');
const { NOTIFICATION_SETTINGS_DEFAULTS } = require('./scripts/lib/seedBootstrapSettings');

const now = new Date();
const timestamp = admin.firestore.Timestamp.fromDate(now);
const isoNow = now.toISOString();
const todayKey = isoNow.slice(0, 10);
const yesterdayKey = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
const tomorrowKey = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
const nextMonthIso = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString();

async function seedFirestore() {
    console.log('[start] Seeding Firestore with system-aware data...');

    try {
        const batch = db.batch();

        batch.set(db.collection('appSettings').doc('notifications'), {
            ...NOTIFICATION_SETTINGS_DEFAULTS,
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
            updatedBy: USER_IDS.SUPER_ADMIN,
        });

        batch.set(db.collection('branches').doc(BRANCH_IDS.HQ), {
            name: 'FreshMart Central',
            branchName: 'FreshMart Central',
            address: '100 Main Street, Colombo',
            phone: '0112345678',
            status: 'Active',
            openingHours: '8:00 AM - 9:00 PM',
            managerId: USER_IDS.MANAGER_HQ,
            manager: 'Kavya Perera',
            managerName: 'Kavya Perera',
            isMainBranch: true,
            imageUrl: '',
            createdAt: timestamp,
            updatedAt: timestamp,
        });

        batch.set(db.collection('branches').doc(BRANCH_IDS.EAST), {
            name: 'FreshMart East',
            branchName: 'FreshMart East',
            address: '55 Lake Road, Batticaloa',
            phone: '0112345679',
            status: 'Active',
            openingHours: '8:30 AM - 8:30 PM',
            managerId: USER_IDS.MANAGER_EAST,
            manager: 'Arun Fernando',
            managerName: 'Arun Fernando',
            isMainBranch: false,
            imageUrl: '',
            createdAt: timestamp,
            updatedAt: timestamp,
        });

        batch.set(db.collection('suppliers').doc(SUPPLIER_IDS.FRESH_FARMS), {
            supplierId: SUPPLIER_IDS.FRESH_FARMS,
            name: 'Fresh Farms Distribution',
            supplierName: 'Fresh Farms Distribution',
            contact_person: 'Ruwan Senanayake',
            phone: '0776123001',
            email: 'orders@freshfarms.local',
            address: '12 Farm Estate Road',
            status: 'Active',
            created_at: now,
            updated_at: now,
        });

        batch.set(db.collection('suppliers').doc(SUPPLIER_IDS.BAKERS), {
            supplierId: SUPPLIER_IDS.BAKERS,
            name: 'City Bakers Wholesale',
            supplierName: 'City Bakers Wholesale',
            contact_person: 'Madhavi Silva',
            phone: '0776123002',
            email: 'sales@citybakers.local',
            address: '87 Bakery Lane',
            status: 'Active',
            created_at: now,
            updated_at: now,
        });

        batch.set(db.collection('suppliers').doc(SUPPLIER_IDS.INACTIVE), {
            supplierId: SUPPLIER_IDS.INACTIVE,
            name: 'Inactive Legacy Supplier',
            supplierName: 'Inactive Legacy Supplier',
            contact_person: 'Legacy User',
            phone: '0776123003',
            email: 'legacy@suppliers.local',
            address: 'Old Trade Zone',
            status: 'Inactive',
            created_at: now,
            updated_at: now,
        });

        batch.set(db.collection('categories').doc(CATEGORY_IDS.DAIRY), {
            name: 'Dairy',
            description: 'Fresh milk, cheese, yogurt and refrigerated dairy products.',
            suppliers: [SUPPLIER_IDS.FRESH_FARMS],
            imageUrl: '',
            created_at: now,
            updated_at: now,
        });

        batch.set(db.collection('categories').doc(CATEGORY_IDS.BAKERY), {
            name: 'Bakery',
            description: 'Bread, buns and baked goods delivered daily.',
            suppliers: [SUPPLIER_IDS.BAKERS],
            imageUrl: '',
            created_at: now,
            updated_at: now,
        });

        batch.set(db.collection('categories').doc(CATEGORY_IDS.BEVERAGES), {
            name: 'Beverages',
            description: 'Juices, bottled drinks and ready-to-drink items.',
            suppliers: [SUPPLIER_IDS.FRESH_FARMS],
            imageUrl: '',
            created_at: now,
            updated_at: now,
        });

        batch.set(db.collection('products').doc(PRODUCT_IDS.MILK), {
            name: 'Milk 1L',
            sku: 'DAI-001',
            category: 'Dairy',
            categoryId: CATEGORY_IDS.DAIRY,
            price: 3.5,
            unit: 'Bottle',
            description: 'Fresh whole milk in a premium bottle.',
            imageUrl: 'products/milk.png',
            quantity: 50,
            min_stock_alert: 10,
            location: 'Aisle 1',
            branch: 'FreshMart Central',
            branchId: BRANCH_IDS.HQ,
            branchName: 'FreshMart Central',
            created_at: now,
            updated_at: now,
        });

        batch.set(db.collection('products').doc(PRODUCT_IDS.BREAD), {
            name: 'Whole Grain Bread',
            sku: 'BAK-001',
            category: 'Bakery',
            categoryId: CATEGORY_IDS.BAKERY,
            price: 2.2,
            unit: 'Loaf',
            description: 'Freshly baked whole grain bread.',
            imageUrl: 'products/bread.png',
            quantity: 20,
            min_stock_alert: 5,
            location: 'Aisle 2',
            branch: 'FreshMart Central',
            branchId: BRANCH_IDS.HQ,
            branchName: 'FreshMart Central',
            created_at: now,
            updated_at: now,
        });

        batch.set(db.collection('products').doc(PRODUCT_IDS.JUICE), {
            name: 'Orange Juice 500ml',
            sku: 'BEV-001',
            category: 'Beverages',
            categoryId: CATEGORY_IDS.BEVERAGES,
            price: 1.8,
            unit: 'Bottle',
            description: 'Chilled orange juice for grab-and-go sales.',
            imageUrl: '',
            quantity: 35,
            min_stock_alert: 8,
            location: 'Cooler 1',
            branch: 'FreshMart East',
            branchId: BRANCH_IDS.EAST,
            branchName: 'FreshMart East',
            created_at: now,
            updated_at: now,
        });

        batch.set(db.collection('attendance').doc('attendance-staff-hq-today'), {
            staffId: USER_IDS.STAFF_HQ,
            date: todayKey,
            checkIn: '09:00',
            checkOut: '18:00',
            status: 'Present',
            remarks: 'Seeded attendance record',
            branch: 'FreshMart Central',
            branchId: BRANCH_IDS.HQ,
            branchName: 'FreshMart Central',
            createdAt: timestamp,
            updatedAt: timestamp,
        });

        batch.set(db.collection('attendance').doc('attendance-staff-east-yesterday'), {
            staffId: USER_IDS.STAFF_EAST,
            date: yesterdayKey,
            checkIn: '09:15',
            checkOut: '18:10',
            status: 'Late',
            remarks: 'Traffic delay',
            branch: 'FreshMart East',
            branchId: BRANCH_IDS.EAST,
            branchName: 'FreshMart East',
            createdAt: timestamp,
            updatedAt: timestamp,
        });

        batch.set(db.collection('tasks').doc(TASK_IDS.HQ_STOCK_CHECK), {
            title: 'Morning Stock Check',
            description: 'Verify refrigerator stock levels before opening.',
            priority: 'High',
            type: 'One Time',
            date: tomorrowKey,
            branch: 'FreshMart Central',
            branchId: BRANCH_IDS.HQ,
            branchName: 'FreshMart Central',
            taskKind: 'task',
            isRecurring: false,
            recurrence: null,
            recurrenceDays: [],
            recurrenceMonthDays: [],
            status: 'Pending',
            assignments: [
                { staffId: USER_IDS.STAFF_HQ, status: 'Pending' },
            ],
            createdBy: USER_IDS.ADMIN,
            createdAt: timestamp,
            updatedAt: timestamp,
        });

        batch.set(db.collection('tasks').doc(TASK_IDS.EAST_CLEANING_TEMPLATE), {
            title: 'Store Closing Checklist',
            description: 'Nightly cleanup and final closing routine.',
            priority: 'Medium',
            type: 'Weekly',
            branch: 'FreshMart East',
            branchId: BRANCH_IDS.EAST,
            branchName: 'FreshMart East',
            taskKind: 'recurring-template',
            isRecurring: true,
            recurrence: 'weekly',
            recurrenceDays: ['Monday', 'Wednesday', 'Friday'],
            recurrenceMonthDays: [],
            status: 'Pending',
            assignments: [
                { staffId: USER_IDS.STAFF_EAST, status: 'Pending' },
            ],
            createdBy: USER_IDS.ADMIN,
            createdAt: timestamp,
            updatedAt: timestamp,
        });

        batch.set(db.collection('tickets').doc(TICKET_IDS.FREEZER), {
            ticketId: 'TKT-1001',
            subject: 'Freezer temperature fluctuation',
            priority: 'High',
            assignTo: 'Olivia Admin - HQ',
            assignedToId: USER_IDS.ADMIN,
            description: 'The freezer temperature is unstable during the evening shift.',
            imageUrl: null,
            documentUrl: null,
            status: 'Open',
            createdBy: USER_IDS.MANAGER_HQ,
            createdByName: 'Kavya Perera',
            createdByRole: 'manager',
            branch: 'FreshMart Central',
            createdAt: isoNow,
            updatedAt: isoNow,
            messages: [
                {
                    senderId: USER_IDS.MANAGER_HQ,
                    senderName: 'Kavya Perera',
                    senderRole: 'manager',
                    text: 'Ticket Created. Subject: Freezer temperature fluctuation\nPriority: High',
                    timestamp: isoNow,
                },
            ],
        });

        batch.set(db.collection('forms').doc(FORM_IDS.OPENING_CHECKLIST), {
            name: 'Opening Checklist',
            description: 'Mandatory branch opening verification form.',
            mustFill: true,
            mustFillOptions: {
                type: 'daily',
            },
            fields: [
                { id: 'store_clean', type: 'checkbox', label: 'Store cleaned before opening', required: true },
                { id: 'cash_float', type: 'text', label: 'Cash float verified', required: true },
                { id: 'notes', type: 'textarea', label: 'Opening notes', required: false },
            ],
            branches: ['FreshMart Central'],
            branchIds: [BRANCH_IDS.HQ],
            branch: 'FreshMart Central',
            branchId: BRANCH_IDS.HQ,
            branchName: 'FreshMart Central',
            createdAt: isoNow,
            updatedAt: isoNow,
        });

        batch.set(db.collection('form_submissions').doc('submission-opening-checklist-hq'), {
            formId: FORM_IDS.OPENING_CHECKLIST,
            formName: 'Opening Checklist',
            data: {
                store_clean: true,
                cash_float: 'Verified by Kavya',
                notes: 'All counters opened on time.',
            },
            submittedBy: USER_IDS.MANAGER_HQ,
            submittedByName: 'Kavya Perera',
            branch: 'FreshMart Central',
            branchId: BRANCH_IDS.HQ,
            branchName: 'FreshMart Central',
            status: 'Submitted',
            createdAt: isoNow,
            updatedAt: isoNow,
        });

        batch.set(db.collection('licenses').doc(LICENSE_IDS.BUSINESS), {
            title: 'Business Operating Permit',
            status: 'Active',
            branch: 'FreshMart Central',
            branchId: BRANCH_IDS.HQ,
            branchName: 'FreshMart Central',
            reminderDays: 30,
            startDate: isoNow,
            endDate: nextMonthIso,
            createdAt: timestamp,
            updatedAt: timestamp,
        });

        batch.set(db.collection('notifications').doc('notification-seeded-1'), {
            type: 'staff_created',
            title: 'Seeded Notification',
            message: 'This is a sample notification seeded for dashboard and mobile verification.',
            icon: 'notifications-outline',
            priority: 'medium',
            mode: null,
            recipientId: null,
            recipientRole: ['admin', 'super-admin', 'manager'],
            branch: 'FreshMart Central',
            branches: ['FreshMart Central'],
            sourceType: 'system',
            sourceId: 'seed',
            route: '/notifications',
            readBy: [],
            createdBy: USER_IDS.SUPER_ADMIN,
            createdByName: 'System Owner',
            createdAt: timestamp,
            pushStatus: 'pending',
            pushStatusReason: 'seeded_record',
        });

        await batch.commit();

        console.log('[done] Firestore seeding completed.');
        console.log('   - Branches, suppliers, categories, and products linked');
        console.log('   - Users can log in with seeded roles and branch relationships');
        console.log('   - Attendance, tasks, tickets, forms, license, and settings seeded');
        process.exit(0);
    } catch (error) {
        console.error('[error] Firestore seeding failed:', error);
        process.exit(1);
    }
}

seedFirestore();
